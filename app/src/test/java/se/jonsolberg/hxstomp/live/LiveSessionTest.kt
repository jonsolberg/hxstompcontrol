/*
 * HX Stomp Control
 * Copyright (C) 2026 Jon Solberg
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
package se.jonsolberg.hxstomp.live

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test
import se.jonsolberg.hxstomp.usb.BulkTransport

/** A pretend pedal that answers the live protocol well enough to exercise the session. */
class FakePedal(private val preset: ByteArray) : BulkTransport {
    val sent = ArrayList<Frame>()
    private val out = ArrayDeque<ByteArray>()
    private var streamPos = -1
    var refuse: Long? = null
    var pushes = ArrayList<ByteArray>()
    var silent = false
    /** IRs stored by op 9: slot → (name, samples). */
    val irs = LinkedHashMap<Long, Pair<String, ByteArray>>()
    private var accum: ByteArray? = null
    private var credited = 0
    /** Stop crediting after this many units (a pedal that stops taking data). */
    var creditLimit = Int.MAX_VALUE

    private fun device(src: Int) = when (src) {
        Wire.PRIMARY.host -> Wire.PRIMARY.device
        Wire.EDIT.host -> Wire.EDIT.device
        else -> Wire.STATUS.device
    }

    private fun reply(f: Frame, body: ByteArray) {
        out.add(Frame(device(f.src), f.src, f.seq, f.cmd, 0, body).encode())
    }

    private fun rep(map: MpMap): ByteArray {
        val m = Mp.encode(map)
        return byteArrayOf(0, 0, 6, 0) + byteArrayOf(m.size.toByte(), (m.size shr 8).toByte(), 0, 0) + m
    }

    override fun write(data: ByteArray, timeoutMs: Int): Int {
        if (silent) return -1
        val f = Frame.decodeOne(data, 0).first
        sent.add(f)
        when (f.cmd) {
            Wire.CMD_IDLE -> pushes.forEach { out.add(Frame(Wire.STATUS.device, Wire.STATUS.host, 0, Wire.CMD_CHUNK, 0, it).encode()) }.also { pushes.clear() }
            Wire.CMD_HANDSHAKE -> reply(f, byteArrayOf(0x50, 0x33, 0x33, 0))
            Wire.CMD_CHUNK -> when {
                f.src == Wire.EDIT.host && streamPos >= 0 -> {
                    val end = minOf(preset.size, streamPos + 1000)
                    reply(f, preset.copyOfRange(streamPos, end))
                    streamPos = if (end >= preset.size) -1 else end
                }
                f.seq == 3 && (f.arg == 0x1009L || f.arg == 0x1020L) -> reply(f, ByteArray(0)) // handshake
                f.src == Wire.EDIT.host || f.src == Wire.STATUS.host -> {} // credits, no answer
                else -> reply(f, ByteArray(0))
            }
            Wire.CMD_OPEN, Wire.CMD_STREAM -> {
                // a chunked transfer: a TLV whose declared length is longer than the frame, and its continuations
                val partial = f.body.size >= 8 && f.body[0] == Tlv.MARKER_CMD.toByte() &&
                    (8 + ((f.body[4].toInt() and 0xFF) or ((f.body[5].toInt() and 0xFF) shl 8))) > f.body.size
                if (f.src == Wire.EDIT.host && f.cmd == Wire.CMD_OPEN && (accum != null || partial)) {
                    val a = (accum ?: ByteArray(0)) + f.body
                    val need = 8 + ((a[4].toInt() and 0xFF) or ((a[5].toInt() and 0xFF) shl 8))
                    while (credited < creditLimit && (a.size >= (credited + 1) * 512 || (a.size >= need && credited * 512 < a.size))) {
                        credited++; out.add(Frame(Wire.EDIT.device, Wire.EDIT.host, 0, Wire.CMD_CHUNK, 0).encode())
                    }
                    if (a.size >= need) { accum = null; credited = 0; write(Frame(f.src, f.dst, f.seq, f.cmd, f.arg, a.copyOf(need)).encode(), timeoutMs) }
                    else accum = a
                    return data.size
                }
                val tlv = Tlv.parse(f.body)
                val body = tlv?.let { runCatching { Mp.read(it.second, 0).first as MpMap }.getOrNull() }
                if (body == null) { reply(f, byteArrayOf(tlv?.first?.toByte() ?: 0)); return data.size }
                val txn = body[102L] as Long
                val op = body[100L] as Long
                val r = refuse
                when {
                    r != null && op != Edits.OP_READ_OPEN && op != Edits.OP_READ_PREP && op != Edits.OP_READ_INFO ->
                        reply(f, rep(MpMap(102L to txn, 103L to 255L, 104L to MpMap(111L to r))))
                    op == Edits.OP_READ_INFO ->
                        reply(f, rep(MpMap(102L to txn, 103L to 0L, 104L to MpMap(107L to 0L, 108L to 5L, 109L to "Test\u0000", 92L to 0L))))
                    op == Edits.OP_STREAM_START -> {
                        // the captured stream's own reply map starts at 8 with {102: cd xx xx}
                        val c0 = preset.copyOfRange(0, 1000)
                        c0[11] = (txn shr 8).toByte(); c0[12] = txn.toByte()
                        reply(f, c0); streamPos = 1000
                    }
                    op == Edits.OP_IR_UPLOAD -> {
                        val t = body[101L] as MpMap
                        irs[t[112L] as Long] = Pair(Mp.text(t[109L]) ?: "", (t[110L] as String).toByteArray(Charsets.ISO_8859_1))
                        reply(f, rep(MpMap(102L to txn, 103L to 1L, 104L to null)))
                    }
                    op == Edits.OP_IR_LIST -> reply(f, rep(MpMap(102L to txn, 103L to 0L, 104L to irs.map { (k, v) ->
                        MpMap(112L to k, 109L to v.first, 114L to 1L, 115L to 3L,
                            104L to java.security.MessageDigest.getInstance("MD5").digest(v.second).joinToString("") { "%02x".format(it) })
                    })))
                    else -> reply(f, rep(MpMap(102L to txn, 103L to 0L, 104L to null)))
                }
            }
        }
        return data.size
    }

    override fun read(buf: ByteArray, timeoutMs: Int): Int {
        val b = out.removeFirstOrNull() ?: return -1
        b.copyInto(buf)
        return b.size
    }
}

class LiveSessionTest {
    private val stream = javaClass.getResourceAsStream("/fretwire/preset1_stream.msgpack.bin")!!.readBytes()

    private fun session(p: FakePedal) = LiveSession(p, sleep = {}).also { it.connect() }

    @Test fun connectsAndReadsThePreset() {
        val p = FakePedal(stream)
        val s = session(p)
        assertEquals(10, p.sent.size)
        val (info, json) = s.readPreset()
        assertEquals("Test", info!!.name)
        assertEquals(5L, info.index)
        assertTrue(json.contains("\"model\":591"))
    }

    @Test fun countersFollowTheHandshake() {
        val p = FakePedal(stream)
        val s = session(p)
        p.sent.clear()
        s.setEnabled(3, false)
        val edit = p.sent[0]
        assertEquals(Wire.EDIT.host, edit.src)
        assertEquals(4, edit.seq)
        assertEquals(0x1009L, edit.arg)
        // the fire-and-forget credit after the edit, with the reply's length added to the arg
        val credit = p.sent[1]
        assertEquals(Wire.CMD_CHUNK, credit.cmd)
        assertEquals(5, credit.seq)
        assertTrue(credit.arg > 0x1009L)
    }

    @Test fun pushesAreReportedAndAcknowledged() {
        val p = FakePedal(stream)
        val s = session(p)
        val push = byteArrayOf(0, 0, 4, 0, 0x11, 0, 0, 0) + byteArrayOf(0x82.toByte(), 0x69, 0x31, 0x6a, 0x84.toByte(), 0x52, 0x00, 0x44, 0x05, 0x79, 0x11, 0x6a, 0x82.toByte(), 0x62, 0x02, 0x3b, 0xc2.toByte())
        p.pushes.add(push)
        p.sent.clear()
        val ev = s.poll()
        assertEquals(listOf(mapOf("type" to "bypass", "slot" to 2L, "on" to false)), ev)
        val ack = p.sent.last()
        assertEquals(Wire.STATUS.host, ack.src)
        assertEquals(Wire.CMD_CHUNK, ack.cmd)
        assertEquals(0x1009L + push.size, ack.arg)
    }

    @Test fun refusalsBecomeErrors() {
        val p = FakePedal(stream)
        val s = session(p)
        p.refuse = -306
        try { s.swapModel(5, 1, 2); fail("should have been refused") } catch (e: LiveSession.LiveException) {
            assertTrue(e.message!!.contains("two Mic+IR cabs"))
        }
    }

    @Test fun aDeadPedalIsMarkedLost() {
        val p = FakePedal(stream)
        val s = session(p)
        p.silent = true
        try { s.poll(); fail() } catch (_: LiveSession.LiveException) { }
        assertTrue(s.lost)
        s.close() // must not try to talk to it
    }

    @Test fun closeSendsSessionCloseOnEachChannel() {
        val p = FakePedal(stream)
        val s = session(p)
        p.sent.clear()
        s.close()
        assertEquals(listOf(Wire.STATUS.host, Wire.EDIT.host, Wire.PRIMARY.host), p.sent.filter { it.cmd == Wire.CMD_HANDSHAKE }.map { it.src })
    }

    @Test fun neverSendsAWholePresetWrite() {
        val p = FakePedal(stream)
        val s = session(p)
        s.readPreset(); s.setEnabled(1, true); s.switchSnapshot(1); s.addBlock(3, 76, -1); s.deleteBlock(3)
        s.moveBlock(2, 3); s.savePreset(0, 5, "X"); s.renamePreset(0, 5, "Y"); s.assignSwitch(2, 0, true)
        for (f in p.sent) {
            val tlv = Tlv.parse(f.body) ?: continue
            val v = runCatching { Mp.read(tlv.second, 0).first }.getOrNull() as? MpMap ?: continue
            assertTrue("op 21 must never be sent", v[100L] != 21L)
        }
    }

    @Test fun runnerConnectsEditsAndCloses() {
        val p = FakePedal(stream)
        var closed = false
        val events = java.util.concurrent.LinkedBlockingQueue<String>()
        val r = LiveRunner({ p to { closed = true } }, { events.add(it) }, beatMs = 20)
        val first = java.util.concurrent.LinkedBlockingQueue<Pair<Boolean, String>>()
        r.start { ok, s -> first.add(ok to s) }
        val (ok, payload) = first.poll(5, java.util.concurrent.TimeUnit.SECONDS)!!
        assertTrue(payload, ok)
        assertTrue(payload.startsWith("{\"info\":{\"bank\":0,\"index\":5,\"name\":\"Test\""))
        val done = java.util.concurrent.LinkedBlockingQueue<Pair<Boolean, String>>()
        r.submit(LiveRunner.Cmd("param", mapOf("slot" to 5, "index" to 0, "value" to listOf("f", 0.5)), { a, b -> done.add(a to b) }))
        assertEquals(true to "{}", done.poll(5, java.util.concurrent.TimeUnit.SECONDS))
        Thread.sleep(100) // a few heartbeats
        assertTrue(p.sent.count { it.cmd == Wire.CMD_IDLE } >= 3)
        r.stop()
        assertTrue(closed)
        assertTrue(p.sent.takeLast(3).all { it.cmd == Wire.CMD_HANDSHAKE })
    }

    @Test fun uploadsAnIrInPacedChunks() {
        val pedal = FakePedal(javaClass.getResourceAsStream("/fretwire/preset1_stream.msgpack.bin")!!.readBytes())
        val s = LiveSession(pedal)
        s.connect()
        val blob = ByteArray(Edits.IR_SAMPLES * 4) { (it % 7).toByte() }
        val before = pedal.sent.size
        val dir = s.irUpload(9, "Cab", blob)
        assertEquals("Cab", pedal.irs[9L]!!.first)
        assertTrue(pedal.irs[9L]!!.second.contentEquals(blob))
        assertEquals(9L, dir.single()["slot"])
        // every data frame fits one 512-byte bulk packet (496 + 16-byte header at most)
        val up = pedal.sent.drop(before).filter { it.src == Wire.EDIT.host && it.cmd == Wire.CMD_OPEN && it.body.size < 8000 } // (the fake records the reassembled TLV too)
        assertTrue(up.map { it.body.size }.toString(), up.all { it.body.size <= 496 } && up.count { it.body.size == 496 } >= 16)
        s.close()
    }

    @Test fun stopsWhenThePedalStopsTakingData() {
        val pedal = FakePedal(javaClass.getResourceAsStream("/fretwire/preset1_stream.msgpack.bin")!!.readBytes())
        val s = LiveSession(pedal)
        s.connect()
        pedal.creditLimit = 2
        val e = runCatching { s.irUpload(9, "Cab", ByteArray(Edits.IR_SAMPLES * 4)) }.exceptionOrNull()
        assertTrue("${e?.message}", e is LiveSession.LiveException && e.message!!.contains("stopped taking data"))
        // it stopped right after the uncredited unit: 3 units of 512 bytes = 6 data frames, not all 34
        assertTrue(pedal.sent.count { it.src == Wire.EDIT.host && it.cmd == Wire.CMD_OPEN && it.body.size in setOf(496, 16) } <= 8)
    }
}
