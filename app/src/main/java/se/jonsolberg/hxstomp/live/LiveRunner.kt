/*
 * HX Stomp Control
 * Copyright (C) 2026 Jon Solberg
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
package se.jonsolberg.hxstomp.live

import se.jonsolberg.hxstomp.usb.BulkTransport
import java.util.concurrent.LinkedBlockingQueue
import java.util.concurrent.TimeUnit

/**
 * Owns a live session on one background thread: runs the commands from the UI in order and the
 * heartbeat in between, so the pedal is read at least every [beatMs] and never left waiting.
 *
 * [open] opens and claims the USB interface; it's called again (fresh) for each connection attempt,
 * since releasing the interface clears a half-open session on the pedal.
 * [events] gets JSON for everything the UI should know: {"type": "preset" | "bypass" | "param" |
 * "snapshot" | "closed" | "status", …}.
 */
class LiveRunner(
    private val open: () -> Pair<BulkTransport, () -> Unit>,
    private val events: (String) -> Unit,
    private val log: (String) -> Unit = {},
    private val beatMs: Long = 250,
) {
    /** One request from the UI. [reply] gets (ok, JSON payload or error text). */
    class Cmd(val op: String, val a: Map<String, Any?>, val reply: (Boolean, String) -> Unit)

    private val queue = LinkedBlockingQueue<Cmd>()
    @Volatile private var thread: Thread? = null
    @Volatile private var stopping = false
    @Volatile var connected = false
        private set

    val running get() = thread?.isAlive == true

    fun start(reply: (Boolean, String) -> Unit) {
        if (running) { queue.add(Cmd("read", emptyMap(), reply)); return }
        stopping = false
        thread = Thread({ run(reply) }, "hx-live").apply { isDaemon = true; start() }
    }

    fun submit(cmd: Cmd) {
        if (!running) { cmd.reply(false, "Not connected"); return }
        queue.add(cmd)
    }

    /** Closes the session cleanly. Blocks up to [waitMs] for the thread to finish. */
    fun stop(waitMs: Long = 2500) {
        stopping = true
        val t = thread ?: return
        t.interrupt()
        runCatching { t.join(waitMs) }
    }

    private fun run(firstReply: (Boolean, String) -> Unit) {
        var close: (() -> Unit)? = null
        var s: LiveSession? = null
        try {
            var lastErr: Exception? = null
            for (attempt in 1..3) {
                try {
                    val (io, c) = open()
                    close = c
                    val ss = LiveSession(io, log)
                    ss.connect()
                    s = ss
                    break
                } catch (e: Exception) {
                    lastErr = e
                    log("!! connect attempt $attempt: ${e.message}")
                    close?.invoke(); close = null
                    if (e is LiveSession.LiveException && e.message?.contains("9V") == true) break
                    Thread.sleep(300)
                }
            }
            val session = s ?: throw lastErr ?: IllegalStateException("No connection")
            connected = true
            val (info, preset) = session.readPreset()
            firstReply(true, presetPayload(info, preset))

            var nextBeat = System.currentTimeMillis() + beatMs
            var failedBeats = 0
            while (!stopping) {
                val wait = nextBeat - System.currentTimeMillis()
                val cmd = if (wait > 0) try { queue.poll(wait, TimeUnit.MILLISECONDS) } catch (_: InterruptedException) { null } else null
                if (stopping) { cmd?.reply?.invoke(false, "Disconnected"); break }
                if (cmd != null) {
                    execute(session, cmd)
                    if (session.lost) break
                    continue
                }
                nextBeat = System.currentTimeMillis() + beatMs
                try {
                    val evs = session.poll()
                    failedBeats = 0
                    var reread = false
                    for (e in evs) when (e["type"]) {
                        "preset", "snapshot" -> reread = true
                        "other" -> {}
                        else -> events(Json.of(e))
                    }
                    if (reread) {
                        val (i, p) = session.readPreset()
                        events("""{"type":"preset",${presetPayload(i, p).drop(1)}""")
                    }
                } catch (e: Exception) {
                    log("!! heartbeat: ${e.message}")
                    if (session.lost || ++failedBeats >= 3) {
                        events(Json.of(mapOf("type" to "closed", "reason" to (e.message ?: "The pedal stopped answering"))))
                        return
                    }
                }
            }
        } catch (e: Exception) {
            log("!! live: ${e.javaClass.simpleName}: ${e.message}")
            if (!connected) firstReply(false, e.message ?: e.javaClass.simpleName)
            else events(Json.of(mapOf("type" to "closed", "reason" to (e.message ?: "Lost the connection"))))
        } finally {
            while (true) queue.poll()?.reply?.invoke(false, "Disconnected") ?: break
            runCatching { s?.close() }
            runCatching { close?.invoke() }
            if (connected && stopping) events(Json.of(mapOf("type" to "closed", "reason" to null)))
            connected = false
            thread = null
        }
    }

    private fun presetPayload(info: Parse.Info?, preset: String) =
        """{"info":${Json.of(info?.json())},"preset":$preset}"""

    private fun int(a: Map<String, Any?>, k: String): Int =
        (a[k] as? Number)?.toInt() ?: throw IllegalArgumentException("missing $k")

    private fun value(v: Any?): Edits.Value {
        val l = v as? List<*> ?: throw IllegalArgumentException("bad value")
        return when (l.getOrNull(0)) {
            "f" -> Edits.Value.F((l[1] as Number).toFloat())
            "i" -> Edits.Value.I((l[1] as Number).toLong())
            "b" -> Edits.Value.B(l[1] as Boolean)
            else -> throw IllegalArgumentException("bad value type")
        }
    }

    private fun execute(s: LiveSession, c: Cmd) {
        val a = c.a
        try {
            fun preset(): String { val (i, p) = s.readPreset(); return presetPayload(i, p) }
            val out: String = when (c.op) {
                "read" -> preset()
                "bypass" -> { s.setEnabled(int(a, "slot"), a["on"] == true); "{}" }
                "param" -> {
                    s.setValue(int(a, "slot"), int(a, "index"), value(a["value"]), a["paired"] == true, a["extra"] == true); "{}"
                }
                "snapshot" -> { s.switchSnapshot(int(a, "index")); preset() }
                "renameSnapshot" -> { s.renameSnapshot(int(a, "index"), a["name"] as String); preset() }
                "select" -> { s.selectPreset(int(a, "bank"), int(a, "index")); preset() }
                "save" -> { s.savePreset(int(a, "bank"), int(a, "index"), a["name"] as String); preset() }
                "clear" -> { s.clearPreset(int(a, "bank"), int(a, "index")); "{}" }
                "rename" -> { s.renamePreset(int(a, "bank"), int(a, "index"), a["name"] as String); "{}" }
                "swap" -> { s.swapModel(int(a, "slot"), int(a, "model"), (a["paired"] as? Number)?.toInt() ?: -1); preset() }
                "add" -> {
                    s.addBlock(int(a, "slot"), int(a, "model"), (a["paired"] as? Number)?.toInt() ?: -1, (a["single"] as? Number)?.toInt())
                    preset()
                }
                "io" -> { s.setIo(int(a, "slot"), (a["input"] as? Number)?.toInt(), (a["output"] as? Number)?.toInt()); preset() }
                "move" -> { s.moveBlock(int(a, "src"), int(a, "dst")); preset() }
                "delete" -> { s.deleteBlock(int(a, "slot")); preset() }
                "assign" -> {
                    if (a["cc"] != null) s.assignBypassMidi(int(a, "slot"), int(a, "cc"))   // HXtra's FS6-FS10 (CC 20-24); 0 takes it away
                    else s.assignSwitch(int(a, "slot"), int(a, "fs") - 1, a["on"] == true)
                    preset()
                }
                "settings" -> Json.of(s.readSettings().mapKeys { it.key.toString() }.mapValues { Parse.typed(it.value) })
                "setting" -> { s.writeSetting(int(a, "id"), value(a["value"])); Json.of(Parse.typed(s.readSetting(int(a, "id")))) }
                "presetSetting" -> { s.writeSetting(int(a, "id"), value(a["value"])); preset() }
                "controller" -> {
                    val slot = int(a, "slot"); val pr = a["paired"] == true; val ix = int(a, "index"); val ex = a["extra"] == true
                    a["source"]?.let { s.assignController(slot, pr, ix, ex, (it as Number).toInt()) }
                    a["min"]?.let { s.controllerTravel(slot, pr, ix, ex, false, value(it)) }
                    a["max"]?.let { s.controllerTravel(slot, pr, ix, ex, true, value(it)) }
                    a["cc"]?.let { s.controllerCc(slot, pr, ix, ex, (it as Number).toInt()) }
                    preset()
                }
                "switch" -> {
                    val sw = int(a, "fs") - 1
                    if (a.containsKey("momentary")) s.switchType(sw, a["momentary"] == true)
                    if (a.containsKey("label")) s.switchLabel(sw, a["label"] as? String)
                    if (a.containsKey("color")) s.switchColor(sw, (a["color"] as? Number)?.toInt())
                    preset()
                }
                "irList" -> Json.of(s.irList())
                "irRename" -> Json.of(s.irRename(int(a, "slot"), a["name"] as String))
                "irDelete" -> Json.of(s.irDelete(int(a, "slot")))
                "favorites" -> Json.of(s.favorites())
                "saveFavorite" -> Json.of(s.saveFavorite(int(a, "slot"), a["name"] as String))
                "irUpload" -> Json.of(s.irUpload(int(a, "slot"), a["name"] as String, java.util.Base64.getDecoder().decode(a["data"] as String)))
                "addFavorite" -> { s.addFavorite(int(a, "slot"), int(a, "index")); preset() }
                "list" -> Json.of(s.listPresets((a["bank"] as? Number)?.toInt() ?: 0).map { mapOf("slot" to it.first, "name" to it.second) })
                else -> throw IllegalArgumentException("unknown command ${c.op}")
            }
            c.reply(true, out)
        } catch (e: Exception) {
            log("!! ${c.op}: ${e.message}")
            c.reply(false, e.message ?: e.javaClass.simpleName)
            // After a refused structural edit, show what the pedal really holds now.
            if (!s.lost && c.op in setOf("swap", "add", "move", "delete", "snapshot", "select", "addFavorite", "controller", "switch", "presetSetting")) {
                runCatching { val (i, p) = s.readPreset(); events("""{"type":"preset",${presetPayload(i, p).drop(1)}""") }
            }
        }
    }
}
