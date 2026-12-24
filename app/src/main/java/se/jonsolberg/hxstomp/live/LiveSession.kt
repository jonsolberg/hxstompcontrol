/*
 * HX Stomp Control
 * Copyright (C) 2026 Jon Solberg
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * A live editing session on the pedal's editor interface. The protocol (handshake, channels,
 * request matching, heartbeat, preset read, edits) follows fretwire
 * (https://github.com/john-baxter-dev/fretwire, MIT). The safety rules – keep reading, acknowledge
 * everything the pedal pushes, never reset the USB device, close the session cleanly – come from
 * fretwire, TonePush (https://github.com/crmne/tonepush, MIT) and hxtra-editor
 * (https://github.com/danisommer/hxtra-editor, GPL-3.0).
 *
 * Not used, on purpose: the whole-preset write (op 21), which can leave the pedal unresponsive,
 * and anything to do with firmware.
 */
package se.jonsolberg.hxstomp.live

import se.jonsolberg.hxstomp.usb.BulkTransport
import java.io.ByteArrayOutputStream
import java.io.IOException

class LiveSession(
    private val io: BulkTransport,
    private val log: (String) -> Unit = {},
    private val sleep: (Long) -> Unit = { Thread.sleep(it) },
    private val now: () -> Long = { System.currentTimeMillis() },
) {
    class LiveException(msg: String) : IOException(msg)

    private val seq = HashMap<Int, Int>()
    private val arg = HashMap<Int, Long>()
    private var txn = 0
    private val pending = ArrayDeque<Frame>()
    private val buf = ByteArray(IN_BUF)
    private var statusUnacked = 0L

    /** True once the pedal stopped taking data – it needs a power cycle, not more traffic. */
    @Volatile var lost = false
        private set
    var closed = false
        private set
    var lastInfo: Parse.Info? = null
        private set

    // ------------------------------------------------------------------ transport

    private fun send(f: Frame) {
        val b = f.encode()
        val n = io.write(b, WRITE_TIMEOUT_MS)
        if (n != b.size) {
            lost = true
            throw LiveException("The pedal stopped accepting data. Unplug its power (the 9V adapter), plug it back in and connect again.")
        }
    }

    /** One bulk read, split into frames. Null on timeout. */
    private fun recv(timeoutMs: Int): List<Frame>? {
        val n = io.read(buf, timeoutMs)
        if (n <= 0) return null
        val frames = try { Frame.decodeAll(buf, n) } catch (e: Frame.Companion.BadFrame) {
            log("!! ${e.message}: ${Wire.hex(buf.copyOf(n), 48)}")
            return emptyList()
        }
        for (f in frames) if (f.src == Wire.STATUS.device) statusUnacked += f.body.size
        return frames
    }

    private fun nextFrame(timeoutMs: Int): Frame? {
        pending.removeFirstOrNull()?.let { return it }
        val deadline = now() + timeoutMs
        while (true) {
            val left = (deadline - now()).toInt()
            if (left <= 0) return null
            val frames = recv(left) ?: return null
            if (frames.isEmpty()) continue
            pending.addAll(frames.drop(1))
            return frames[0]
        }
    }

    private fun requestMatching(f: Frame, timeoutMs: Int = READ_TIMEOUT_MS, accept: (Frame) -> Boolean = { true }): Frame {
        send(f)
        val skipped = ArrayList<Frame>()
        try {
            repeat(MAX_SKIP) {
                val r = nextFrame(timeoutMs) ?: throw LiveException("The pedal didn't answer")
                if (r.dst == f.src && r.cmd != Wire.CMD_IDLE && accept(r)) return r
                skipped.add(r)
            }
            throw LiveException("No matching answer from the pedal")
        } finally {
            val keep = skipped.filter { it.cmd != Wire.CMD_IDLE && it.body.isNotEmpty() }
            for (k in keep.asReversed()) pending.addFirst(k)
            while (pending.size > MAX_PENDING) pending.removeFirst()
        }
    }

    private fun drain() = pending.clear()

    private fun drainWire(quietMs: Int, max: Int) {
        pending.clear()
        var n = 0
        while (n < max && recv(quietMs) != null) n++
    }

    private fun drainCollect(quietMs: Int, max: Int): List<Frame> {
        val out = ArrayList<Frame>()
        while (out.size < max) out.add(pending.removeFirstOrNull() ?: break)
        while (out.size < max) {
            val frames = recv(quietMs) ?: break
            out.addAll(frames)
        }
        return out
    }

    // ------------------------------------------------------------------ channels

    private fun nextSeq(ch: Wire.Channel): Int {
        val v = seq[ch.host] ?: 0
        seq[ch.host] = (v + 1) and 0xFF
        return v
    }
    private fun curArg(ch: Wire.Channel) = arg[ch.host] ?: 0L
    private fun advance(ch: Wire.Channel, d: Long) { arg[ch.host] = (curArg(ch) + d) and 0xFFFF_FFFFL }
    private fun bumpTxn(): Int { txn = (txn + 1) and 0xFFFF; return txn }

    private fun channelRequest(ch: Wire.Channel, cmd: Int, body: ByteArray, txn: Int? = null): Frame {
        val f = Frame(ch.host, ch.device, nextSeq(ch), cmd, curArg(ch), body)
        val reply = requestMatching(f) { txn == null || Wire.replyTxn(it.body) == txn }
        advance(ch, reply.body.size.toLong())
        return reply
    }

    private fun tlv(type: Int, body: ByteArray) = Tlv.command(type, body)

    // ------------------------------------------------------------------ session

    /** Clears what's on the wire and opens the three channels. */
    fun connect() {
        drainWire(120, 64)
        Wire.handshake().forEachIndexed { i, f ->
            val r = requestMatching(f)
            log("<< handshake ${i + 1}/10 cmd %02x %s".format(r.cmd, Wire.hex(r.body, 32)))
        }
        seq.clear(); seq.putAll(Wire.AFTER_HANDSHAKE_SEQ)
        arg.clear(); arg.putAll(Wire.AFTER_HANDSHAKE_ARG)
        statusUnacked = 0
        log("-- live session open")
    }

    /**
     * The heartbeat, every ~250 ms: an idle frame on each channel, then whatever the pedal pushed,
     * then a credit on the status channel for everything it sent, so its queue never fills up.
     */
    fun poll(): List<Map<String, Any?>> {
        for (ch in listOf(Wire.STATUS, Wire.EDIT, Wire.PRIMARY)) send(Frame(ch.host, ch.device, nextSeq(ch), Wire.CMD_IDLE, curArg(ch)))
        val frames = drainCollect(15, 96)
        val events = frames.mapNotNull { if (it.body.isEmpty()) null else Parse.push(it.body) }
        ackStatus()
        return events
    }

    private fun ackStatus() {
        if (statusUnacked == 0L) return
        val ch = Wire.STATUS
        advance(ch, statusUnacked)
        statusUnacked = 0
        send(Frame(ch.host, ch.device, nextSeq(ch), Wire.CMD_CHUNK, curArg(ch)))
    }

    /** Ends the session so the pedal goes back to standing alone. */
    fun close() {
        if (closed) return
        closed = true
        if (lost) return
        for (ch in listOf(Wire.STATUS, Wire.EDIT, Wire.PRIMARY)) {
            try {
                requestMatching(Frame(ch.host, ch.device, nextSeq(ch), Wire.CMD_HANDSHAKE, curArg(ch)), CLOSE_ACK_MS)
            } catch (_: IOException) { }
        }
        drain()
        sleep(150)
        log("-- live session closed")
    }

    // ------------------------------------------------------------------ edits

    private fun sendEdit(body: ByteArray, what: String) {
        drain()
        val t = Wire.replyTxn(body) ?: error("edit without txn")
        val ack = channelRequest(Wire.EDIT, Wire.CMD_OPEN, tlv(Wire.OP_PARAM_SET, body), t)
        Wire.rejection(ack.body)?.let { (rt, code) ->
            if (rt == t) throw LiveException(refusal(what, code))
        }
        val ch = Wire.EDIT
        send(Frame(ch.host, ch.device, nextSeq(ch), Wire.CMD_CHUNK, curArg(ch)))
        ackStatus()
    }

    private fun refusal(what: String, code: Long) = when (code) {
        -306L -> "The pedal refused $what: an HX Stomp preset holds at most two Mic+IR cabs (code -306)."
        else -> "The pedal refused $what (code $code)."
    }

    fun setEnabled(slot: Int, on: Boolean) = sendEdit(Edits.bypass(bumpTxn(), slot, on), "the bypass change")

    fun setValue(slot: Int, index: Int, v: Edits.Value, paired: Boolean, extra: Boolean) =
        sendEdit(Edits.setValue(bumpTxn(), slot, index, v, paired, extra), "the value")

    fun switchSnapshot(index: Int) = sendEdit(Edits.switchSnapshot(bumpTxn(), index), "the snapshot change")

    fun renameSnapshot(index: Int, name: String) = sendEdit(Edits.renameSnapshot(bumpTxn(), index, name), "the snapshot name")

    fun swapModel(slot: Int, model: Int, paired: Int) = sendEdit(Edits.swapModel(bumpTxn(), slot, model, paired), "the model change")

    fun setIo(slot: Int, input: Int?, output: Int?) = sendEdit(Edits.setIo(bumpTxn(), slot, input, output), "the routing")

    fun moveBlock(src: Int, dst: Int) = sendEdit(Edits.moveBlock(bumpTxn(), src, dst), "the move")

    fun addBlock(slot: Int, model: Int, paired: Int, single: Int? = null) {
        // A dual cab or an amp+cab goes in as its single model first, then is swapped to the pair.
        sendEdit(Edits.addBlock(bumpTxn(), slot, single ?: model, -1), "the new block")
        if (paired >= 0 || single != null) {
            try { swapModel(slot, model, paired) } catch (e: LiveException) {
                if (single != null) runCatching { deleteBlock(slot) }
                throw e
            }
        }
    }

    fun deleteBlock(slot: Int) {
        sendEdit(Edits.beginStructural(bumpTxn(), slot), "selecting the block")
        sendEdit(Edits.deleteBlock(bumpTxn(), slot), "removing the block")
    }

    fun assignSwitch(slot: Int, switchZeroBased: Int, on: Boolean) = sendEdit(
        if (on) Edits.bypassToSwitch(bumpTxn(), slot, switchZeroBased) else Edits.bypassOffSwitch(bumpTxn(), slot, switchZeroBased),
        "the footswitch assignment")

    fun assignBypassMidi(slot: Int, cc: Int) = sendEdit(Edits.bypassToMidi(bumpTxn(), slot, cc), "the footswitch assignment")

    fun selectPreset(bank: Int, index: Int) {
        sendEdit(Edits.selectPreset(bumpTxn(), bank, index), "the preset change")
        // The pedal answers "accepted" at once and loads the preset just after; wait until it says so.
        val until = now() + 750
        while (now() < until) {
            sleep(20)
            val i = try { readIdentity() } catch (_: LiveException) { null }
            if (i != null && i.bank == bank.toLong() && i.index == index.toLong()) return
        }
    }

    /**
     * Saving, renaming and emptying presets write the pedal's flash. It answers at once but commits a
     * moment later, and flash writes fired into that window can pile up and jam it (TonePush measured
     * ~300 ms commits and waits 750 ms), so each one is followed by a pause.
     */
    private fun settleFlash() = sleep(750)

    fun savePreset(bank: Int, index: Int, name: String) {
        sendEdit(Edits.savePreset(bumpTxn(), bank, index, name), "saving the preset")
        settleFlash()
    }

    fun clearPreset(bank: Int, index: Int) {
        sendEdit(Edits.clearPreset(bumpTxn(), bank, index), "emptying the preset")
        settleFlash()
    }

    fun renamePreset(bank: Int, index: Int, name: String) {
        val t = bumpTxn()
        drain()
        val ack = channelRequest(Wire.EDIT, Wire.CMD_OPEN, tlv(Wire.OP_SESSION_OPEN, Edits.renamePreset(t, bank, index, name)), t)
        // A reply of 103: 1 means "accepted"; only 255 is a refusal.
        Wire.rejection(ack.body)?.let { throw LiveException(refusal("the new name", it.second)) }
        ackStatus()
        settleFlash()
    }

    // ------------------------------------------------------------------ queries

    /** An edit-channel request whose reply carries data: returns the reply's payload (key 104). */
    private fun query(body: ByteArray, what: String, cmd: Int = Wire.CMD_OPEN): Any? {
        drain()
        val t = Wire.replyTxn(body) ?: error("request without txn")
        val started = now()
        val ack = channelRequest(Wire.EDIT, cmd, tlv(Wire.OP_PARAM_SET, body), t)
        Wire.rejection(ack.body)?.let { (rt, code) -> if (rt == t) throw LiveException(refusal(what, code)) }
        val declared = Parse.declaredLength(ack.body)
        val bytes = if (declared != null && ack.body.size < declared) readStream(ack.body, started, what) else {
            val ch = Wire.EDIT
            send(Frame(ch.host, ch.device, nextSeq(ch), Wire.CMD_CHUNK, curArg(ch)))
            ack.body
        }
        ackStatus()
        return Parse.payload(bytes)
    }

    /** A browse-envelope request (presets, IRs, favourites): the payload, reassembled when chunked. */
    private fun browse(body: ByteArray, what: String, cmd: Int): Any? {
        val t = Wire.replyTxn(body) ?: error("request without txn")
        val started = now()
        val ack = channelRequest(Wire.EDIT, cmd, tlv(Wire.OP_SESSION_OPEN, body), t)
        Wire.rejection(ack.body)?.let { (rt, code) -> if (rt == t) throw LiveException(refusal(what, code)) }
        val declared = Parse.declaredLength(ack.body)
        val bytes = if (declared != null && ack.body.size < declared) readStream(ack.body, started, what) else ack.body
        return Parse.payload(bytes)
    }

    private fun <T> browsing(f: () -> T): T {
        drain(); drainWire(30, 128)
        val t = bumpTxn()
        channelRequest(Wire.EDIT, Wire.CMD_OPEN, tlv(Wire.OP_SESSION_OPEN, Edits.browseOpen(t)), t)
        try { return f() } finally { drain(); ackStatus() }
    }

    /** Device-flash writes to the IR store sit inside one op-255 … op-254 session. */
    private fun <T> irSession(f: () -> T): T {
        drain(); drainWire(30, 128)
        val t = bumpTxn()
        browse(Edits.sessionBegin(t), "opening the IR store", Wire.CMD_OPEN)
        try { return f() } finally {
            runCatching { val e = bumpTxn(); browse(Edits.sessionEnd(e), "closing the IR store", Wire.CMD_STREAM) }
            drain(); ackStatus()
        }
    }

    // ------------------------------------------------------------------ device settings

    /** Every global setting, id → value, in one read (op 85). */
    fun readSettings(): Map<Long, Any?> {
        val out = LinkedHashMap<Long, Any?>()
        val p = query(Edits.readSettings(bumpTxn()), "reading the settings", Wire.CMD_STREAM)
        val groups = (p as? MpMap)?.entries?.map { it.second } ?: (p as? List<*>) ?: emptyList<Any?>()
        for (g in groups) (g as? List<*>)?.forEach { e ->
            (e as? MpMap)?.entries?.forEach { (k, v) -> if (k is Long && v != null) out[k] = v }
        }
        return out
    }

    fun readSetting(id: Int): Any? = Mp.get(query(Edits.readSetting(bumpTxn(), id), "reading a setting", Wire.CMD_STREAM), 119)

    /** Writes a setting. The value must have the type the pedal holds (it refuses others). */
    fun writeSetting(id: Int, v: Edits.Value) = sendEdit(Edits.writeSetting(bumpTxn(), id, v), "the setting")

    // ------------------------------------------------------------------ controllers and footswitches

    fun assignController(slot: Int, paired: Boolean, param: Int, extra: Boolean, source: Int) =
        sendEdit(Edits.assignParam(bumpTxn(), slot, paired, param, extra, source), "the controller")

    fun controllerTravel(slot: Int, paired: Boolean, param: Int, extra: Boolean, max: Boolean, v: Edits.Value) =
        sendEdit(Edits.assignTravel(bumpTxn(), max, slot, paired, param, extra, v), if (max) "the maximum" else "the minimum")

    fun controllerCc(slot: Int, paired: Boolean, param: Int, extra: Boolean, cc: Int) =
        sendEdit(Edits.assignCc(bumpTxn(), slot, paired, param, extra, cc), "the MIDI CC")

    fun switchType(switch: Int, momentary: Boolean) = sendEdit(Edits.switchType(bumpTxn(), switch, momentary), "the switch type")
    fun switchLabel(switch: Int, label: String?) = sendEdit(Edits.switchLabel(bumpTxn(), switch, label), "the switch label")
    fun switchColor(switch: Int, color: Int?) = sendEdit(Edits.switchColor(bumpTxn(), switch, color), "the switch colour")

    // ------------------------------------------------------------------ IRs and favourites

    fun irList(): List<Map<String, Any?>> = browsing { Parse.irDirectory(browse(Edits.irList(bumpTxn()), "the IR list", Wire.CMD_OPEN)) }

    fun irRename(slot: Int, name: String): List<Map<String, Any?>> {
        val dir = irSession {
            browse(Edits.irRename(bumpTxn(), slot, name), "renaming the IR", Wire.CMD_OPEN)
            Parse.irDirectory(browse(Edits.irList(bumpTxn()), "the IR list", Wire.CMD_OPEN))
        }
        settleFlash()
        return dir
    }

    fun irDelete(slot: Int): List<Map<String, Any?>> {
        val dir = irSession {
            browse(Edits.irDelete(bumpTxn(), slot), "deleting the IR", Wire.CMD_OPEN)
            Parse.irDirectory(browse(Edits.irList(bumpTxn()), "the IR list", Wire.CMD_OPEN))
        }
        settleFlash()
        return dir
    }

    /** Saves the block in [slot] as a new favourite (the first free index) and returns the new list. */
    fun saveFavorite(slot: Int, name: String): List<Map<String, Any?>> {
        val used = favorites().mapNotNull { (it["index"] as? Long)?.toInt() }.toSet()
        val index = (0 until 1024).first { it !in used }
        sendEdit(Edits.favoriteSave(bumpTxn(), slot, index, name), "the favourite")
        settleFlash()
        return favorites()
    }

    /**
     * Uploads an IR (op 9) into [slot] and checks what the pedal stored: the directory's MD5 of the
     * slot has to equal ours. This writes the pedal's flash, like saving a preset.
     */
    fun irUpload(slot: Int, name: String, blob: ByteArray): List<Map<String, Any?>> {
        require(slot in 0..127) { "IR slot $slot" }
        val md5 = java.security.MessageDigest.getInstance("MD5").digest(blob).joinToString("") { "%02x".format(it) }
        val dir = irSession {
            val t = bumpTxn()
            sendChunked(tlv(Wire.OP_SESSION_OPEN, Edits.irUpload(t, slot, name, blob)), t, "the IR upload",
                "The IR place may be half-written; upload it again once the pedal answers. No other IR is touched.")
            val d = Parse.irDirectory(browse(Edits.irList(bumpTxn()), "the IR list", Wire.CMD_OPEN))
            val got = d.firstOrNull { (it["slot"] as? Long)?.toInt() == slot }
            if (got == null) throw LiveException("The pedal doesn't list the IR after the upload")
            val gotMd5 = got["md5"] as? String
            if (gotMd5 != null && gotMd5 != md5) throw LiveException("The IR didn't arrive intact (checksum differs). Upload it again.")
            d
        }
        settleFlash()
        return dir
    }

    /**
     * A transfer too big for one frame (here the IR upload), paced like HX Edit: 512 bytes per credit,
     * each unit sent as 496 + 16, waiting for the pedal's credit on the edit channel before the next.
     * Stops at the first sign of the pedal falling behind instead of pushing more at it (fretwire's
     * send_chunked_tlv, which is verified on the HX Stomp).
     */
    private fun sendChunked(tlv: ByteArray, txn: Int, what: String, recovery: String): Boolean {
        val ch = Wire.EDIT
        drain()
        val arg = curArg(ch)
        val total = tlv.size
        val chunks = (total + 511) / 512
        val started = now()
        val aside = ArrayList<Frame>()
        var off = 0
        var n = 0
        while (off < total) {
            val unitEnd = minOf(off + 512, total)
            var p = off
            while (p < unitEnd) {
                val e = minOf(p + 496, unitEnd)
                send(Frame(ch.host, ch.device, nextSeq(ch), Wire.CMD_OPEN, arg, tlv.copyOfRange(p, e)))
                p = e
            }
            off = unitEnd
            val waited = now()
            val deadline = waited + 250
            var real = 0
            while (real == 0) {
                val left = (deadline - now()).toInt()
                if (left <= 0) break
                val batch = drainCollect(left, 1)
                if (batch.isEmpty()) break
                for (f in batch) if (f.src == ch.device && f.cmd == Wire.CMD_CHUNK) real++ else aside.add(f)
            }
            val creditMs = now() - waited
            for (f in drainCollect(2, 8)) if (f.src == ch.device && f.cmd == Wire.CMD_CHUNK) real++ else aside.add(f)
            val last = n + 1 >= chunks
            if (!last && real > 0 && creditMs > 22) {
                log("!! $what: slow credit ${creditMs}ms at chunk ${n + 1}/$chunks")
                throw LiveException("The pedal started falling behind during $what, so it was stopped. $recovery If the pedal doesn't answer, unplug its power for a moment.")
            }
            if (!last && real == 0) {
                lost = true
                throw LiveException("The pedal stopped taking data during $what. Unplug its power for a moment, then connect again. $recovery")
            }
            if (now() - started > 30_000) throw LiveException("$what took too long. $recovery")
            n++
        }
        send(Frame(ch.host, ch.device, nextSeq(ch), Wire.CMD_CHUNK, arg))
        val acks = drainCollect(80, 32)
        val acked = (acks + aside).any { Wire.replyTxn(it.body) == txn }
        pending.addAll(aside.filter { it.src == Wire.STATUS.device } + acks.filter { it.src == Wire.STATUS.device })
        log("$what: $total bytes in $chunks chunks, acked=$acked")
        return acked
    }

    fun favorites(): List<Map<String, Any?>> = browsing {
        Parse.favorites(browse(Edits.favoritesList(bumpTxn()), "the favourites", Wire.CMD_STREAM))
    }

    /** Adds favourite [index] at [slot]: the model (and cab), then its stored values one by one. */
    fun addFavorite(slot: Int, index: Int) {
        val reply = browsing { browse(Edits.favoriteRead(bumpTxn(), index), "the favourite", Wire.CMD_STREAM) }
        val rec = Mp.get(reply, 64) ?: reply   // op 113 answers with the record under 64
        val body = Mp.get(rec, 20) ?: throw LiveException("The favourite didn't read")
        val ref = Mp.get(body, 24)
        val model = Mp.long(Mp.get(ref, 25))?.toInt() ?: throw LiveException("The favourite has no model")
        val cab = Mp.long(Mp.get(ref, 26))?.toInt()?.takeIf { it in 0..0xFFFF } ?: -1
        addBlock(slot, model, cab)
        fun apply(group: Any?, paired: Boolean) {
            val values = Mp.get(group, 4) as? List<*> ?: return
            val listed = Mp.long(Mp.get(group, 3))?.toInt() ?: values.size
            values.forEachIndexed { i, v ->
                val tv = when (v) { is Float -> Edits.Value.F(v); is Double -> Edits.Value.F(v.toFloat()); is Long -> Edits.Value.I(v); is Boolean -> Edits.Value.B(v); else -> null }
                    ?: return@forEachIndexed
                if (i >= listed && i > listed) return@forEachIndexed // only one value sits after the listed ones
                runCatching { setValue(slot, i, tv, paired, i >= listed) }.onFailure { log("!! favourite value $i: ${it.message}") }
            }
        }
        apply(Mp.get(body, 11), false)
        if (cab >= 0) apply(Mp.get(body, 12), true)
    }

    // ------------------------------------------------------------------ reading

    private fun readPrologue(): Parse.Info? {
        var t = bumpTxn()
        channelRequest(Wire.EDIT, Wire.CMD_OPEN, tlv(Wire.OP_PARAM_SET, Edits.readOpen(t)), t)
        t = bumpTxn()
        channelRequest(Wire.EDIT, Wire.CMD_STREAM, tlv(Wire.OP_PARAM_SET, Edits.readPrep(t)), t)
        t = bumpTxn()
        val info = channelRequest(Wire.EDIT, Wire.CMD_STREAM, tlv(Wire.OP_PARAM_SET, Edits.readInfo(t)), t)
        return Parse.presetInfo(info.body)
    }

    fun readIdentity(): Parse.Info? {
        drain()
        return readPrologue()?.also { lastInfo = it }
    }

    /** The current preset (the pedal's edit buffer) as JSON, with its name and place. */
    fun readPreset(): Pair<Parse.Info?, String> {
        var last: Exception? = null
        for (attempt in 0 until 3) {
            try {
                return readPresetOnce()
            } catch (e: LiveException) { last = e } catch (e: Parse.StreamException) { last = e }
            if (lost) break
            log("!! preset read failed (${last?.message}), retrying")
            sleep(listOf(150L, 400L, 800L)[attempt])
            drainWire(60, 256)
        }
        throw LiveException(last?.message ?: "Couldn't read the preset")
    }

    private fun readPresetOnce(): Pair<Parse.Info?, String> {
        val started = now()
        drain()
        drainWire(30, 128)
        val before = readPrologue()
        val t = bumpTxn()
        val first = channelRequest(Wire.EDIT, Wire.CMD_STREAM, tlv(Wire.OP_PARAM_SET, Edits.streamStart(t)), t)
        val payload = readStream(first.body, started, "preset")
        ackStatus()
        val after = try {
            val t2 = bumpTxn()
            Parse.presetInfo(channelRequest(Wire.EDIT, Wire.CMD_STREAM, tlv(Wire.OP_PARAM_SET, Edits.readInfo(t2)), t2).body)
        } catch (_: LiveException) { null }
        val info = after ?: before
        lastInfo = info
        return info to Parse.preset(payload)
    }

    /** Pages a stream in with empty CHUNK requests until the declared length is in. */
    private fun readStream(chunk0: ByteArray, started: Long, what: String): ByteArray {
        val out = ByteArrayOutputStream()
        out.write(chunk0)
        val full = chunk0.size
        val target = Parse.declaredLength(chunk0)
        var empties = 0
        val cap = target?.let { it / 32 + 16 } ?: 4096
        for (i in 0 until cap) {
            if (target != null && out.size() >= target) break
            if (now() - started > READ_DEADLINE_MS) throw LiveException("The $what read stopped half way (${out.size()} of ${target ?: "?"} bytes)")
            val chunk = channelRequest(Wire.EDIT, Wire.CMD_CHUNK, ByteArray(0))
            val n = chunk.body.size
            if (target == null) {
                out.write(chunk.body)
                if (n < full) break
            } else if (n == 0 && out.size() < target) {
                if (++empties >= 8) break
            } else {
                out.write(chunk.body)
                if (out.size() >= target) break
                if (n >= full) empties = 0
            }
        }
        drain()
        if (target != null) {
            if (out.size() < target) throw LiveException("The $what read ended ${target - out.size()} bytes short")
            if (out.size() > target + 1) throw LiveException("The $what read got ${out.size() - target} bytes too many")
        }
        return out.toByteArray()
    }

    /** The names in a setlist (bank 0 on an HX Stomp), by position. */
    fun listPresets(bank: Int = 0): List<Pair<Int, String>> {
        var last: Exception? = null
        for (attempt in 0 until 3) {
            try {
                val started = now()
                drain(); drainWire(30, 128)
                var t = bumpTxn()
                channelRequest(Wire.EDIT, Wire.CMD_OPEN, tlv(Wire.OP_SESSION_OPEN, Edits.browseOpen(t)), t)
                t = bumpTxn()
                channelRequest(Wire.EDIT, Wire.CMD_OPEN, tlv(Wire.OP_SESSION_OPEN, Edits.presetsOpen(t)), t)
                t = bumpTxn()
                val first = channelRequest(Wire.EDIT, Wire.CMD_STREAM, tlv(Wire.OP_SESSION_OPEN, Edits.presetsStream(t, bank)), t)
                val list = Parse.presetList(readStream(first.body, started, "preset list"))
                ackStatus()
                return list
            } catch (e: LiveException) { last = e } catch (e: Parse.StreamException) { last = e }
            if (lost) break
            sleep(listOf(150L, 400L, 800L)[attempt])
            drainWire(60, 256)
        }
        throw LiveException(last?.message ?: "Couldn't list the presets")
    }

    companion object {
        const val IN_BUF = 1024
        const val READ_TIMEOUT_MS = 3000
        const val WRITE_TIMEOUT_MS = 2000
        const val CLOSE_ACK_MS = 300
        const val READ_DEADLINE_MS = 10_000L
        const val MAX_SKIP = 64
        const val MAX_PENDING = 32
    }
}
