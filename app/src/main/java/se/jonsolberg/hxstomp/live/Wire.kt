/*
 * HX Stomp Control
 * Copyright (C) 2026 Jon Solberg
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * The framing, channels and handshake follow fretwire's documented protocol
 * (https://github.com/john-baxter-dev/fretwire, MIT) – see THIRD_PARTY_NOTICES.md.
 */
package se.jonsolberg.hxstomp.live

/**
 * One frame on the editor interface (bulk 0x01 / 0x81). 16-byte little-endian header:
 *   0 len u16 (= 8 + body), 2 0, 3 magic, 4 src u16, 6 dst u16, 8 0, 9 seq, 10 0, 11 cmd, 12 arg u32,
 * then the body, padded to 4 bytes. Several frames can share one bulk transfer.
 */
data class Frame(
    val src: Int,
    val dst: Int,
    val seq: Int,
    val cmd: Int,
    val arg: Long,
    val body: ByteArray = ByteArray(0),
    val magic: Int = MAGIC,
) {
    fun encode(): ByteArray {
        val len = 8 + body.size
        require(len <= 0xFFFF) { "frame body too large" }
        val padded = (HEADER + body.size + 3) and 3.inv()
        val out = ByteArray(padded)
        out[0] = len.toByte(); out[1] = (len shr 8).toByte()
        out[3] = magic.toByte()
        out[4] = src.toByte(); out[5] = (src shr 8).toByte()
        out[6] = dst.toByte(); out[7] = (dst shr 8).toByte()
        out[9] = seq.toByte()
        out[11] = cmd.toByte()
        for (i in 0 until 4) out[12 + i] = (arg shr (8 * i)).toByte()
        body.copyInto(out, HEADER)
        return out
    }

    override fun equals(other: Any?) = other is Frame && src == other.src && dst == other.dst && seq == other.seq &&
        cmd == other.cmd && arg == other.arg && magic == other.magic && body.contentEquals(other.body)
    override fun hashCode() = (src * 31 + dst) * 31 + seq * 7 + cmd + body.contentHashCode()
    override fun toString() = "Frame(%04x→%04x seq %d cmd %02x arg %x, %d bytes)".format(src, dst, seq, cmd, arg, body.size)

    companion object {
        const val MAGIC = 0x18
        const val MAGIC_HANDSHAKE = 0x28
        const val HEADER = 16

        class BadFrame(msg: String) : Exception(msg)

        /** Decodes one frame at [off]; returns it and the padded number of bytes it took. */
        fun decodeOne(buf: ByteArray, off: Int, end: Int = buf.size): Pair<Frame, Int> {
            if (end - off < HEADER) throw BadFrame("short frame (${end - off} bytes)")
            fun u16(i: Int) = (buf[off + i].toInt() and 0xFF) or ((buf[off + i + 1].toInt() and 0xFF) shl 8)
            val len = u16(0)
            if (len < 8) throw BadFrame("bad length $len")
            val bodyLen = len - 8
            if (off + HEADER + bodyLen > end) throw BadFrame("frame runs past the transfer ($len)")
            var arg = 0L
            for (i in 0 until 4) arg = arg or ((buf[off + 12 + i].toLong() and 0xFF) shl (8 * i))
            val f = Frame(
                src = u16(4), dst = u16(6), seq = buf[off + 9].toInt() and 0xFF, cmd = buf[off + 11].toInt() and 0xFF,
                arg = arg, body = buf.copyOfRange(off + HEADER, off + HEADER + bodyLen), magic = buf[off + 3].toInt() and 0xFF,
            )
            return f to ((HEADER + bodyLen + 3) and 3.inv())
        }

        fun decodeAll(buf: ByteArray, end: Int = buf.size): List<Frame> {
            val out = ArrayList<Frame>()
            var off = 0
            while (end - off >= HEADER) {
                val (f, used) = decodeOne(buf, off, end)
                out.add(f)
                off += maxOf(used, HEADER)
            }
            return out
        }
    }
}

/** The command TLV carried in a frame body: marker u16, type u16, length u32, value. */
object Tlv {
    const val MARKER_CMD = 0x0001

    fun command(type: Int, value: ByteArray): ByteArray {
        val out = ByteArray(8 + value.size)
        out[0] = MARKER_CMD.toByte()
        out[2] = type.toByte(); out[3] = (type shr 8).toByte()
        for (i in 0 until 4) out[4 + i] = (value.size shr (8 * i)).toByte()
        value.copyInto(out, 8)
        return out
    }

    /** The TLV type and value of a body, or null if it isn't one. */
    fun parse(body: ByteArray): Pair<Int, ByteArray>? {
        if (body.size < 8) return null
        val type = (body[2].toInt() and 0xFF) or ((body[3].toInt() and 0xFF) shl 8)
        var len = 0L
        for (i in 0 until 4) len = len or ((body[4 + i].toLong() and 0xFF) shl (8 * i))
        if (8 + len > body.size) return null
        return type to body.copyOfRange(8, 8 + len.toInt())
    }
}

object Wire {
    // Commands (frame byte 11).
    const val CMD_HANDSHAKE = 0x02 // also session close
    const val CMD_OPEN = 0x04
    const val CMD_CHUNK = 0x08
    const val CMD_STREAM = 0x0C
    const val CMD_IDLE = 0x10

    // TLV types.
    const val OP_SESSION_OPEN = 0x0002
    const val OP_PARAM_SET = 0x0006

    /** A channel: the host's id (frame src on the way out) and the device's id. */
    data class Channel(val host: Int, val device: Int)

    val PRIMARY = Channel(0x1001, 0x03EF)
    val EDIT = Channel(0x1080, 0x03ED)
    val STATUS = Channel(0x1002, 0x03F0)

    /** The ten handshake frames, byte for byte as HX Edit sends them. */
    fun handshake(): List<Frame> {
        val out = ArrayList<Frame>()
        data class H(val ch: Channel, val idOp: Int, val chunkArg: Long, val extra: Boolean)
        for (h in listOf(H(PRIMARY, 5, 0x1020, true), H(EDIT, 6, 0x1009, false), H(STATUS, 4, 0x1009, false))) {
            out += Frame(h.ch.host, h.ch.device, 0, CMD_HANDSHAKE, 0x21000100, byteArrayOf(0x00, 0x10, 0x00, 0x00), MAGIC_HANDSHAKE_)
            out += Frame(h.ch.host, h.ch.device, 2, CMD_OPEN, 0x1000, Tlv.command(h.idOp, byteArrayOf(h.idOp.toByte())))
            out += Frame(h.ch.host, h.ch.device, 3, CMD_CHUNK, h.chunkArg)
            if (h.extra) out += Frame(h.ch.host, h.ch.device, 4, CMD_HANDSHAKE, h.chunkArg)
        }
        return out
    }
    private const val MAGIC_HANDSHAKE_ = Frame.MAGIC_HANDSHAKE

    /** Sequence and buffer counters after the handshake. */
    val AFTER_HANDSHAKE_SEQ = mapOf(PRIMARY.host to 5, EDIT.host to 4, STATUS.host to 4)
    val AFTER_HANDSHAKE_ARG = mapOf(PRIMARY.host to 0x1020L, EDIT.host to 0x1009L, STATUS.host to 0x1009L)

    /** The transaction id (key 102) in the first map of a reply, if present. */
    fun replyTxn(body: ByteArray): Int? {
        for (i in 0 until minOf(body.size, 24)) {
            val b = body[i].toInt() and 0xFF
            if (b in 0x81..0x8f && i + 1 < body.size && body[i + 1].toInt() == 0x66) {
                if (i + 2 >= body.size) return null
                val v = body[i + 2].toInt() and 0xFF
                return when {
                    v <= 0x7f -> v
                    v == 0xcc && i + 3 < body.size -> body[i + 3].toInt() and 0xFF
                    v == 0xcd && i + 4 < body.size -> ((body[i + 3].toInt() and 0xFF) shl 8) or (body[i + 4].toInt() and 0xFF)
                    else -> null
                }
            }
        }
        return null
    }

    /** The txn and device code of a refused edit (`{102: txn, 103: 255, 104: {111: code}}`), else null. */
    fun rejection(body: ByteArray): Pair<Int, Long>? {
        val root = Mp.locateRoot(body, 32) { Mp.get(it, 103) != null } ?: return null
        if (Mp.long(Mp.get(root, 103)) != 255L) return null
        val txn = (Mp.long(Mp.get(root, 102)) ?: 0L).toInt()
        val code = Mp.long(Mp.get(Mp.get(root, 104), 111)) ?: 0L
        return txn to code
    }

    fun hex(b: ByteArray, max: Int = b.size): String =
        b.take(max).joinToString("") { "%02x".format(it) } + if (b.size > max) "…" else ""
}
