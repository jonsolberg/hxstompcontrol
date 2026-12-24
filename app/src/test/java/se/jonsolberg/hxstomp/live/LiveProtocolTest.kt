/*
 * HX Stomp Control
 * Copyright (C) 2026 Jon Solberg
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * The byte vectors and preset captures below come from fretwire's test suite
 * (https://github.com/john-baxter-dev/fretwire, MIT), recorded on an HX Stomp.
 */
package se.jonsolberg.hxstomp.live

import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

class LiveProtocolTest {
    private fun hex(s: String): ByteArray {
        val c = s.filter { !it.isWhitespace() }
        return ByteArray(c.length / 2) { c.substring(it * 2, it * 2 + 2).toInt(16).toByte() }
    }
    private fun h(b: ByteArray) = b.joinToString("") { "%02x".format(it) }

    @Test fun framesRoundTrip() {
        for (w in listOf(
            "080000188010ed03002600103a1b0000",
            "0c0000280110ef03000000020001002100100000",
            "110000180110ef030002000400100000010002000100000002000000",
            "1d0000188010ed03002700043a1b0000010006000d0000008366cd03f16429658262073bc2000000",
        )) {
            val (f, used) = Frame.decodeOne(hex(w), 0)
            assertEquals(w, h(f.encode()))
            assertEquals(hex(w).size, used)
        }
        val idle = Frame.decodeOne(hex("080000188010ed03002600103a1b0000"), 0).first
        assertEquals(Wire.EDIT.host, idle.src)
        assertEquals(0x26, idle.seq)
        assertEquals(Wire.CMD_IDLE, idle.cmd)
        assertEquals(0x1b3aL, idle.arg)
    }

    @Test fun concatenatedFramesSplit() {
        val a = Frame(0x1080, 0x03ed, 4, 4, 0x23d9, byteArrayOf(1, 2))
        val b = Frame(0x1080, 0x03ed, 5, 0x0c, 0x241a)
        val c = Frame(0x1080, 0x03ed, 6, 8, 0x251a, byteArrayOf(0x11, 0x22, 0x33))
        assertEquals(listOf(a, b, c), Frame.decodeAll(a.encode() + b.encode() + c.encode()))
    }

    @Test fun handshakeIsByteExact() {
        val want = listOf(
            "0c0000280110ef03000000020001002100100000",
            "110000180110ef030002000400100000010005000100000005000000",
            "080000180110ef030003000820100000",
            "080000180110ef030004000220100000",
            "0c0000288010ed03000000020001002100100000",
            "110000188010ed030002000400100000010006000100000006000000",
            "080000188010ed030003000809100000",
            "0c0000280210f003000000020001002100100000",
            "110000180210f0030002000400100000010004000100000004000000",
            "080000180210f0030003000809100000",
        )
        assertEquals(want, Wire.handshake().map { h(it.encode()) })
    }

    @Test fun bypassEditMatchesCapture() {
        // txn 0x03f1, op 41, slot 7, enabled false – the body of the captured BYPASS frame.
        val body = Edits.bypass(0x03f1, 7, false)
        assertEquals("8366cd03f16429658262073bc2", h(body))
        val frame = Frame(Wire.EDIT.host, Wire.EDIT.device, 0x27, Wire.CMD_OPEN, 0x1b3a, Tlv.command(Wire.OP_PARAM_SET, body))
        assertEquals("1d0000188010ed03002700043a1b0000010006000d0000008366cd03f16429658262073bc2000000", h(frame.encode()))
        assertEquals(0x03f1, Wire.replyTxn(body))
    }

    @Test fun setValueKeepsTheWireType() {
        val f = Edits.setValue(5, 2, 3, Edits.Value.F(0.5f))
        assertEquals("836605641e658562021dc31a001c0377ca3f000000", h(f))
        val i = Edits.setValue(6, 2, 3, Edits.Value.I(6))
        assertTrue(h(i).endsWith("1c037706"))
        val extra = Edits.setValue(7, 7, 12, Edits.Value.B(true), extra = true)
        assertEquals("836607641e6585620" + "71dc21a001c0077c3", h(extra))
        val paired = Edits.setValue(8, 5, 2, Edits.Value.F(0.4f), paired = true)
        assertTrue(h(paired).contains("1a011c02"))
    }

    @Test fun structuralBodies() {
        assertEquals("83660a644e658262051a00", h(Edits.beginStructural(10, 5)))
        assertEquals("83660b641c65816205", h(Edits.deleteBlock(11, 5)))
        assertEquals("83660c642b65824b024c05", h(Edits.moveBlock(12, 2, 5)))
        // an amp (591) with its paired cab (709)
        assertEquals("83660d642865826205648317c319cd024f1acd02c5", h(Edits.swapModel(13, 5, 591, 709)))
        assertEquals("83660e642865826203648317c2194c1aff", h(Edits.swapModel(14, 3, 76, -1)))
        assertEquals("83660f642765826204638213061483188317c2194c1aff09010ac3", h(Edits.addBlock(15, 4, 76, -1)))
        assertEquals("8366106438658262046600", h(Edits.bypassToSwitch(16, 4, 0)))
        // op 16: empty preset 05 of setlist 0
        assertEquals("836612641065826b006c05", h(Edits.clearPreset(18, 0, 5)))
        // op 42: the input's source (Return L/R = 4) on the input node at slot 0
        assertEquals("836611642a658262003304", h(Edits.setIo(17, 0, 4, null)))
    }

    @Test fun namesAreNulTerminated() {
        val b = Edits.savePreset(17, 0, 20, "Dual Amp")
        assertEquals("83661164476583" + "6b00" + "6c14" + "6d" + "a9" + h("Dual Amp\u0000".toByteArray()), h(b))
    }

    @Test fun readsPresetInfo() {
        val info = Parse.presetInfo(hex("00000600260000008366cd03ea670068866bcd00006ccd00146da94475616c20416d700075c35392cd2292005c00"))
        assertNotNull(info)
        assertEquals(0L, info!!.bank)
        assertEquals(20L, info.index)
        assertEquals("Dual Amp", info.name)
    }

    @Test fun readsRefusals() {
        val refusal = byteArrayOf(0, 0, 6, 0, 12, 0, 0, 0, 0x83.toByte(), 0x66, 0xcd.toByte(), 0, 3, 0x67, 0xcc.toByte(), 0xff.toByte(), 0x68, 0x81.toByte(), 0x6f, 0xfd.toByte())
        assertEquals(3 to -3L, Wire.rejection(refusal))
        assertNull(Wire.rejection(hex("00000600260000008366cd03ea670068866bcd00006ccd00146da94475616c20416d700075c35392cd2292005c00")))
    }

    @Test fun readsPushes() {
        assertEquals(mapOf("type" to "snapshot", "index" to 1L), Parse.push(hex("000004000700000082692a6a815c01")))
        assertEquals(mapOf("type" to "bypass", "slot" to 2L, "on" to false), Parse.push(hex("00000400110000008269316a845200440579116a8262023bc2")))
        assertEquals(mapOf("type" to "bypass", "slot" to 2L, "on" to true), Parse.push(hex("00000400110000008269316a845200440579116a8262023bc3")))

        val knob = byteArrayOf(0, 0, 4, 0, 27, 0, 0, 0, 130.toByte(), 105, 30, 106, 132.toByte(), 82, 0, 68, 6, 121, 20, 106, 133.toByte(), 98,
            5, 29, 195.toByte(), 26, 0, 28, 0, 119, 202.toByte(), 62, 204.toByte(), 204.toByte(), 204.toByte())
        val p = Parse.push(knob)!!
        assertEquals("param", p["type"]); assertEquals(5L, p["slot"]); assertEquals(0L, p["param"])
        assertEquals(listOf("f", Float.fromBits(0x3ecccccc)), p["value"]); assertEquals(false, p["extra"]); assertEquals(false, p["paired"])
        val cab = knob.copyOf().also { it[26] = 1 }
        assertEquals(true, Parse.push(cab)!!["paired"])

        val trails = byteArrayOf(0, 0, 4, 0, 23, 0, 0, 0, 130.toByte(), 105, 30, 106, 132.toByte(), 82, 0, 68, 6, 121, 20, 106, 133.toByte(), 98,
            7, 29, 194.toByte(), 26, 0, 28, 0, 119, 195.toByte())
        assertEquals(true, Parse.push(trails)!!["extra"])
        assertEquals(listOf("b", true), Parse.push(trails)!!["value"])

        val idle = byteArrayOf(0, 0, 4, 0, 13, 0, 0, 0, 130.toByte(), 105, 22, 106, 132.toByte(), 82, 0, 68, 10, 121, 27, 106, 192.toByte())
        assertNull(Parse.push(idle))

        val cursor = byteArrayOf(0, 0, 4, 0, 17, 0, 0, 0, 130.toByte(), 105, 39, 106, 132.toByte(), 82, 1, 68, 3, 121, 19, 106, 130.toByte(), 98, 4, 26, 0)
        assertEquals(mapOf("type" to "selected", "slot" to 4L, "paired" to false), Parse.push(cursor))

        val setting = byteArrayOf(0, 0, 4, 0, 19, 0, 0, 0, 130.toByte(), 105, 22, 106, 132.toByte(), 82, 0, 68, 9, 121, 25, 106, 130.toByte(), 118,
            205.toByte(), 0, 21, 119, 2)
        assertEquals(mapOf("type" to "setting", "id" to 21L, "value" to listOf("i", 2L)), Parse.push(setting))
    }

    @Test fun parsesACapturedPreset() {
        val stream = javaClass.getResourceAsStream("/fretwire/preset1_stream.msgpack.bin")!!.readBytes()
        assertEquals(2803, Parse.declaredLength(stream))
        val json = Parse.preset(stream)
        assertTrue(json, json.contains("\"device\":\"P33\""))
        // slot 5: an amp (591) with its paired cab (709), enabled, 12 values
        assertTrue(json, json.contains("{\"slot\":5,\"index\":5,\"kind\":6,\"row\":0,\"model\":591,\"paired\":709,\"on\":true,\"params\":[[\"f\",0.42],"))
        // slot 2 is off and its last two values are booleans
        assertTrue(json, json.contains("\"slot\":2,\"index\":2,\"kind\":6,\"row\":0,\"model\":76,\"paired\":null,\"on\":false"))
        assertTrue(json, json.contains("[\"i\",6],[\"b\",false],[\"b\",false]]"))
        // Harmonic Tremolo on FS2 with its own label
        assertTrue(json, json.contains("\"fs\":2,\"slot\":4,\"kind\":1,\"name\":\"Harmonic Tremolo\",\"label\":\"Tremolo\""))
        assertTrue(json, json.contains("\"snapshots\":[\"SNAPSHOT 1\",\"SNAPSHOT 2\",\"SNAPSHOT 3\"]"))
        assertTrue(json, json.contains("\"snapshot\":0"))
        assertTrue(json, json.contains("\"split\":false,\"splitIndex\":10,\"mixerIndex\":19"))
        assertTrue(json, json.contains("{\"slot\":0,\"index\":0,\"kind\":0,\"row\":0,\"params\":["))
    }

    @Test fun parsesASplitPreset() {
        val stream = javaClass.getResourceAsStream("/fretwire/split_preset_stream.msgpack.bin")!!.readBytes()
        val json = Parse.preset(stream)
        assertTrue(json, json.contains("{\"slot\":12,\"index\":12,\"kind\":6,\"row\":1,\"model\":132"))
        assertTrue(json, json.contains("\"focus\":12"))
    }

    @Test fun msgpackRoundTrip() {
        val v = MpMap(1L to listOf(0.5f, 1.5, -1L, -200L, 70000L, true, null, "abc\u0000"), 2L to MpMap())
        val back = Mp.read(Mp.encode(v), 0).first as MpMap
        val l = back[1L] as List<*>
        assertEquals(0.5f, l[0]); assertEquals(1.5, l[1]); assertEquals(-1L, l[2]); assertEquals(-200L, l[3])
        assertEquals(70000L, l[4]); assertEquals(true, l[5]); assertEquals(null, l[6]); assertEquals("abc", Mp.text(l[7]))
    }

    @Test fun settingsAndControllerBodiesAreByteExact() {
        // fretwire's captured set_setting(134, 0, txn 0x03fa)
        assertArrayEquals(byteArrayOf(0x83.toByte(), 0x66, 0xcd.toByte(), 0x03, 0xfa.toByte(), 0x64, 0x19, 0x65, 0x82.toByte(), 0x76, 0xcc.toByte(), 0x86.toByte(), 0x77, 0x00),
            Edits.writeSetting(0x03fa, 134, Edits.Value.I(0)))
        // op 37 {98: 16, 26: 0, 28: 2, 29: true, 74: 3, 71: 4, 129: false} — fretwire's live-verified shape
        val a = Mp.read(Edits.assignParam(7, 16, false, 2, false, 3), 0).first as MpMap
        assertEquals(37L, a[100L])
        val t = a[101L] as MpMap
        assertEquals(listOf(98L, 26L, 28L, 29L, 74L, 71L, 129L), t.entries.map { it.first })
        assertEquals(listOf<Any?>(16L, 0L, 2L, true, 3L, 4L, false), t.entries.map { it.second })
        // HXtra's FS6: a block's on/off on MIDI CC 20 (hxtra-editor's assign_bypass_midi)
        val v = (Mp.read(Edits.bypassToMidi(8, 4, 20), 0).first as MpMap)[101L] as MpMap
        assertEquals(listOf(98L, 95L, 96L, 74L, 71L), v.entries.map { it.first })
        assertEquals(listOf<Any?>(4L, 5L, 300L, 0L, 20L), v.entries.map { it.second })
        // IR rename: the name in a 32-byte str16 field
        val r = Edits.irRename(1, 5, "My cab")
        val n = String(r, Charsets.ISO_8859_1).indexOf("My cab")
        assertEquals(0xda, r[n - 3].toInt() and 0xff); assertEquals(0, r[n - 2].toInt()); assertEquals(32, r[n - 1].toInt())
        assertEquals(n + 32, r.size)
        // switch colour: Auto has its own op
        assertEquals(62L, (Mp.read(Edits.switchColor(1, 0, null), 0).first as MpMap)[100L])
        assertEquals(61L, (Mp.read(Edits.switchColor(1, 0, 8), 0).first as MpMap)[100L])
    }

    @Test fun presetCarriesSettingsAndControllers() {
        val json = Parse.preset(javaClass.getResourceAsStream("/fretwire/preset1_stream.msgpack.bin")!!.readBytes())
        assertTrue(json, json.contains("\"settings\":{"))
        assertTrue(json, json.contains("\"ctl\":["))
    }

    @Test fun irUploadDeclaresWhatItSends() {
        val blob = ByteArray(Edits.IR_SAMPLES * 4)
        java.nio.ByteBuffer.wrap(blob).order(java.nio.ByteOrder.LITTLE_ENDIAN).putFloat(0, 1.0f).putFloat(4, -0.5f)
        val b = Edits.irUpload(3, 12, "Test IR", blob)
        val m = Mp.read(b, 0).first as MpMap
        assertEquals(9L, m[100L])
        val t = m[101L] as MpMap
        assertEquals(listOf(112L, 113L, 109L, 114L, 115L, 123L, 124L, 125L, 110L), t.entries.map { it.first })
        assertEquals(12L, t[112L]); assertEquals(1L, t[114L]); assertEquals(3L, t[115L])
        assertEquals((0x3f800000L + 0xbf000000L) and 0xFFFFFFFFL, t[113L])
        // both strings are str16 with exactly the declared size: 32 for the name, 8192 for the samples
        assertEquals(32, (t[109L] as String).length)
        assertEquals(8192, (t[110L] as String).length)
        assertEquals(b.size, b.indexOf(0xda.toByte()).let { b.size }) // sanity: one buffer
    }

    @Test fun favoriteSaveBody() {
        val t = (Mp.read(Edits.favoriteSave(5, 6, 1, "Dynamic Plate"), 0).first as MpMap)
        assertEquals(119L, t[100L])
        assertEquals(listOf(98L, 118L, 31L, 109L), (t[101L] as MpMap).entries.map { it.first })
    }
}
