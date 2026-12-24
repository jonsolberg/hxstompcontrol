/*
 * HX Stomp Control
 * Copyright (C) 2026 Jon Solberg
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
package se.jonsolberg.hxstomp.live

import java.io.ByteArrayOutputStream

/**
 * MessagePack for the live protocol. Unlike the older reader in usb/, it keeps the wire types:
 *  - Long for every integer, Float for float32 (0xca), Double for float64 (0xcb), Boolean,
 *  - String for str, holding the raw bytes as Latin-1 (use [Mp.text] / [Mp.bytes]), ByteArray for bin,
 *  - List<Any?> for arrays and [MpMap] (ordered pairs) for maps.
 * The pedal refuses an edit whose value has the wrong wire type, so float vs int vs bool matters.
 */
class MpMap(val entries: List<Pair<Any?, Any?>>) {
    constructor(vararg pairs: Pair<Any?, Any?>) : this(pairs.toList())

    operator fun get(key: Long): Any? = entries.firstOrNull { (it.first as? Long) == key }?.second
    fun has(key: Long): Boolean = entries.any { (it.first as? Long) == key }
    override fun toString(): String = entries.joinToString(", ", "{", "}") { "${it.first}: ${Mp.show(it.second)}" }
}

object Mp {
    class DecodeException(msg: String) : Exception(msg)

    // ------------------------------------------------------------------ reading

    /** Reads one value at [start]. Returns the value and the offset just after it. */
    fun read(buf: ByteArray, start: Int, end: Int = buf.size): Pair<Any?, Int> {
        val r = Reader(buf, start, end)
        val v = r.value(0)
        return v to r.pos
    }

    /** Reads consecutive values until the data ends or a value fails to decode (at most [max]). */
    fun readSequence(buf: ByteArray, max: Int): Pair<List<Any?>, Int> {
        val out = ArrayList<Any?>()
        var pos = 0
        while (pos < buf.size && out.size < max) {
            try {
                val (v, next) = read(buf, pos)
                out.add(v); pos = next
            } catch (_: DecodeException) { break }
        }
        return out to pos
    }

    private class Reader(val b: ByteArray, var pos: Int, val end: Int) {
        fun need(n: Int) { if (n < 0 || pos + n > end) throw DecodeException("truncated at $pos") }
        fun u8(): Int { need(1); return b[pos++].toInt() and 0xFF }
        fun be(n: Int): Long { need(n); var v = 0L; repeat(n) { v = (v shl 8) or (b[pos++].toLong() and 0xFF) }; return v }
        fun bytes(n: Int): ByteArray { need(n); return b.copyOfRange(pos, pos + n).also { pos += n } }
        // Kept byte for byte (Latin-1): a str can carry a binary blob, like the preset itself.
        fun str(n: Int) = String(bytes(n), Charsets.ISO_8859_1)
        fun len(n: Int): Int { val v = be(n); if (v > Int.MAX_VALUE || v > (end - pos).toLong() * 2 + 16) throw DecodeException("bad length $v"); return v.toInt() }

        fun value(depth: Int): Any? {
            if (depth > 64) throw DecodeException("nested too deep")
            val t = u8()
            return when {
                t <= 0x7f -> t.toLong()
                t in 0x80..0x8f -> map(t and 0x0f, depth)
                t in 0x90..0x9f -> array(t and 0x0f, depth)
                t in 0xa0..0xbf -> str(t and 0x1f)
                t >= 0xe0 -> (t - 0x100).toLong()
                else -> when (t) {
                    0xc0 -> null
                    0xc2 -> false
                    0xc3 -> true
                    0xc4 -> bytes(len(1))
                    0xc5 -> bytes(len(2))
                    0xc6 -> bytes(len(4))
                    0xca -> Float.fromBits(be(4).toInt())
                    0xcb -> Double.fromBits(be(8))
                    0xcc -> be(1)
                    0xcd -> be(2)
                    0xce -> be(4)
                    0xcf -> be(8)
                    0xd0 -> be(1).toByte().toLong()
                    0xd1 -> be(2).toShort().toLong()
                    0xd2 -> be(4).toInt().toLong()
                    0xd3 -> be(8)
                    0xd9 -> str(len(1))
                    0xda -> str(len(2))
                    0xdb -> str(len(4))
                    0xdc -> array(len(2), depth)
                    0xdd -> array(len(4), depth)
                    0xde -> map(len(2), depth)
                    0xdf -> map(len(4), depth)
                    0xc7 -> { val n = len(1); u8(); bytes(n) }
                    0xc8 -> { val n = len(2); u8(); bytes(n) }
                    0xc9 -> { val n = len(4); u8(); bytes(n) }
                    0xd4 -> { u8(); bytes(1) }
                    0xd5 -> { u8(); bytes(2) }
                    0xd6 -> { u8(); bytes(4) }
                    0xd7 -> { u8(); bytes(8) }
                    0xd8 -> { u8(); bytes(16) }
                    else -> throw DecodeException("bad type 0x%02x".format(t))
                }
            }
        }

        fun array(n: Int, depth: Int): List<Any?> {
            if (n > end - pos) throw DecodeException("bad array length $n")
            return ArrayList<Any?>(n).also { l -> repeat(n) { l.add(value(depth + 1)) } }
        }

        fun map(n: Int, depth: Int): MpMap {
            if (n * 2 > end - pos) throw DecodeException("bad map length $n")
            val l = ArrayList<Pair<Any?, Any?>>(n)
            repeat(n) { val k = value(depth + 1); l.add(k to value(depth + 1)) }
            return MpMap(l)
        }
    }

    // ------------------------------------------------------------------ writing (rmpv-style minimal widths)

    /** A str written with a str16 header whatever its length (HX Edit's fixed-width name fields). */
    class Str16(val latin1: String)

    fun encode(v: Any?): ByteArray = ByteArrayOutputStream().also { write(it, v) }.toByteArray()

    fun write(o: ByteArrayOutputStream, v: Any?) {
        when (v) {
            null -> o.write(0xc0)
            is Boolean -> o.write(if (v) 0xc3 else 0xc2)
            is Int -> int(o, v.toLong())
            is Long -> int(o, v)
            is Float -> { o.write(0xca); be(o, v.toRawBits().toLong(), 4) }
            is Str16 -> { val b = v.latin1.toByteArray(Charsets.ISO_8859_1); o.write(0xda); be(o, b.size.toLong(), 2); o.write(b) }
            is Double -> { o.write(0xcb); be(o, v.toRawBits(), 8) }
            is String -> {
                val b = v.toByteArray(Charsets.UTF_8)
                when {
                    b.size < 32 -> o.write(0xa0 or b.size)
                    b.size < 256 -> { o.write(0xd9); o.write(b.size) }
                    b.size < 65536 -> { o.write(0xda); be(o, b.size.toLong(), 2) }
                    else -> { o.write(0xdb); be(o, b.size.toLong(), 4) }
                }
                o.write(b)
            }
            is ByteArray -> {
                when {
                    v.size < 256 -> { o.write(0xc4); o.write(v.size) }
                    v.size < 65536 -> { o.write(0xc5); be(o, v.size.toLong(), 2) }
                    else -> { o.write(0xc6); be(o, v.size.toLong(), 4) }
                }
                o.write(v)
            }
            is List<*> -> {
                when {
                    v.size < 16 -> o.write(0x90 or v.size)
                    v.size < 65536 -> { o.write(0xdc); be(o, v.size.toLong(), 2) }
                    else -> { o.write(0xdd); be(o, v.size.toLong(), 4) }
                }
                v.forEach { write(o, it) }
            }
            is MpMap -> {
                val n = v.entries.size
                when {
                    n < 16 -> o.write(0x80 or n)
                    n < 65536 -> { o.write(0xde); be(o, n.toLong(), 2) }
                    else -> { o.write(0xdf); be(o, n.toLong(), 4) }
                }
                v.entries.forEach { write(o, it.first); write(o, it.second) }
            }
            else -> throw IllegalArgumentException("can't encode ${v.javaClass}")
        }
    }

    private fun int(o: ByteArrayOutputStream, v: Long) {
        if (v >= 0) when {
            v < 128 -> o.write(v.toInt())
            v < 256 -> { o.write(0xcc); o.write(v.toInt()) }
            v < 65536 -> { o.write(0xcd); be(o, v, 2) }
            v < 0x1_0000_0000L -> { o.write(0xce); be(o, v, 4) }
            else -> { o.write(0xcf); be(o, v, 8) }
        } else when {
            v >= -32 -> o.write(v.toInt() and 0xff)
            v >= -128 -> { o.write(0xd0); o.write(v.toInt() and 0xff) }
            v >= -32768 -> { o.write(0xd1); be(o, v, 2) }
            v >= Int.MIN_VALUE -> { o.write(0xd2); be(o, v, 4) }
            else -> { o.write(0xd3); be(o, v, 8) }
        }
    }

    private fun be(o: ByteArrayOutputStream, v: Long, n: Int) {
        for (i in n - 1 downTo 0) o.write(((v ushr (8 * i)) and 0xff).toInt())
    }

    // ------------------------------------------------------------------ helpers

    fun get(v: Any?, key: Long): Any? = (v as? MpMap)?.get(key)
    fun long(v: Any?): Long? = v as? Long
    fun bool(v: Any?): Boolean? = v as? Boolean
    /** A str or bin value as text, without the trailing NULs the pedal adds. */
    fun text(v: Any?): String? = when (v) {
        is String -> String(v.toByteArray(Charsets.ISO_8859_1), Charsets.UTF_8).trimEnd('\u0000')
        is ByteArray -> String(v, Charsets.UTF_8).trimEnd('\u0000')
        else -> null
    }
    fun bytes(v: Any?): ByteArray? = when (v) {
        is ByteArray -> v
        is String -> v.toByteArray(Charsets.ISO_8859_1)
        else -> null
    }

    /**
     * Finds the MessagePack container that starts within the first [maxScan] bytes, decodes the
     * furthest, and passes [accept]. Replies carry a short binary prefix before their map.
     */
    fun locateRoot(buf: ByteArray, maxScan: Int, accept: (Any?) -> Boolean = { true }): Any? {
        var best: Any? = null
        var bestLen = -1
        for (off in 0 until minOf(maxScan, buf.size)) {
            try {
                val (v, next) = read(buf, off)
                if ((v is MpMap || v is List<*>) && next - off > bestLen && accept(v)) { best = v; bestLen = next - off }
            } catch (_: DecodeException) { }
        }
        return best
    }

    fun show(v: Any?): String = when (v) {
        is String -> "\"" + text(v) + "\""
        is ByteArray -> "bin(${v.size})"
        is List<*> -> v.joinToString(", ", "[", "]") { show(it) }
        else -> v.toString()
    }
}
