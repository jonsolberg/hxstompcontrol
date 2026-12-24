/*
 * HX Stomp Control
 * Copyright (C) 2026 Jon Solberg
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Edit bodies as documented by fretwire (https://github.com/john-baxter-dev/fretwire, MIT).
 * Each is a MessagePack map {102: txn, 100: op, 101: target}. The whole-preset write (op 21)
 * and everything to do with firmware are deliberately left out.
 */
package se.jonsolberg.hxstomp.live

object Edits {
    const val OP_RENAME_PRESET = 6L
    const val OP_CLEAR_PRESET = 16L
    const val OP_SELECT = 20L
    const val OP_READ_INFO = 23L
    const val OP_READ_PREP = 24L
    const val OP_STREAM_START = 22L
    const val OP_DELETE_BLOCK = 28L
    const val OP_SET_VALUE = 30L
    const val OP_ADD_BLOCK = 39L
    const val OP_SET_IO = 42L
    const val OP_SWAP_MODEL = 40L
    const val OP_BYPASS = 41L
    const val OP_MOVE_BLOCK = 43L
    const val OP_BYPASS_TO_SWITCH = 56L
    const val OP_BYPASS_OFF_SWITCH = 57L
    const val OP_SAVE_PRESET = 71L
    const val OP_READ_OPEN = 76L
    const val OP_BEGIN_STRUCT = 78L
    const val OP_SWITCH_SNAPSHOT = 88L
    const val OP_RENAME_SNAPSHOT = 89L
    const val OP_BROWSE_OPEN = 254L
    const val OP_PRESETS_OPEN = 0L
    const val OP_PRESETS_STREAM = 1L
    const val OP_WRITE_SETTING = 25L
    const val OP_READ_SETTINGS = 85L
    const val OP_ASSIGN_PARAM = 37L
    const val OP_ASSIGN_MIN = 65L
    const val OP_ASSIGN_MAX = 66L
    const val OP_ASSIGN_CC = 64L
    const val OP_SWITCH_TYPE = 58L
    const val OP_SWITCH_LABEL = 59L
    const val OP_SWITCH_LABEL_CLEAR = 60L
    const val OP_SWITCH_COLOR = 61L
    const val OP_SWITCH_COLOR_AUTO = 62L
    const val OP_IR_RENAME = 10L
    const val OP_IR_LIST = 13L
    const val OP_IR_DELETE = 15L
    const val OP_SESSION_BEGIN = 255L
    const val OP_FAV_LIST = 112L
    const val OP_FAV_READ = 113L
    const val OP_FAV_SAVE = 119L
    const val OP_IR_UPLOAD = 9L
    /** Samples in an uploaded IR: the device stores 256 << n; HX Edit sends 2048 (declared 1 × 256 × 2^3). */
    const val IR_SAMPLES = 2048

    private fun body(txn: Int, op: Long, target: Any?): ByteArray =
        Mp.encode(MpMap(102L to txn.toLong(), 100L to op, 101L to target))

    private fun m(vararg p: Pair<Long, Any?>) = MpMap(p.map { it.first as Any? to it.second })

    private fun z(name: String) = name + "\u0000"

    /** A parameter value in the type the pedal expects for it. */
    sealed class Value {
        data class F(val v: Float) : Value()
        data class I(val v: Long) : Value()
        data class B(val v: Boolean) : Value()
        fun wire(): Any = when (this) { is F -> v; is I -> v; is B -> v }
    }

    fun bypass(txn: Int, slot: Int, enabled: Boolean) = body(txn, OP_BYPASS, m(98L to slot.toLong(), 59L to enabled))

    /**
     * Sets one value. [paired] picks an amp+cab block's cab; [extra] addresses the value after the
     * model's own list (Trails on delays and reverbs, Mic on legacy cabs) with index 0.
     */
    fun setValue(txn: Int, slot: Int, paramIndex: Int, value: Value, paired: Boolean = false, extra: Boolean = false) =
        body(txn, OP_SET_VALUE, m(
            98L to slot.toLong(),
            29L to !extra,
            26L to (if (paired) 1L else 0L),
            28L to (if (extra) 0L else paramIndex.toLong()),
            119L to value.wire(),
        ))

    fun selectPreset(txn: Int, bank: Int, preset: Int) = body(txn, OP_SELECT, m(107L to bank.toLong(), 108L to preset.toLong()))

    fun savePreset(txn: Int, bank: Int, slot: Int, name: String) =
        body(txn, OP_SAVE_PRESET, m(107L to bank.toLong(), 108L to slot.toLong(), 109L to z(name)))

    fun renamePreset(txn: Int, bank: Int, slot: Int, name: String) =
        body(txn, OP_RENAME_PRESET, m(107L to bank.toLong(), 108L to slot.toLong(), 109L to z(name)))

    /** Empties a stored preset (op 16, as HX Edit's restore does for empty slots; documented by TonePush). */
    fun clearPreset(txn: Int, bank: Int, slot: Int) = body(txn, OP_CLEAR_PRESET, m(107L to bank.toLong(), 108L to slot.toLong()))

    fun switchSnapshot(txn: Int, index: Int) = body(txn, OP_SWITCH_SNAPSHOT, m(92L to index.toLong()))

    fun renameSnapshot(txn: Int, index: Int, name: String) = body(txn, OP_RENAME_SNAPSHOT, m(92L to index.toLong(), 109L to z(name)))

    private fun modelRef(model: Int, paired: Int) = m(23L to (paired >= 0), 25L to model.toLong(), 26L to paired.toLong())

    fun swapModel(txn: Int, slot: Int, model: Int, paired: Int) =
        body(txn, OP_SWAP_MODEL, m(98L to slot.toLong(), 100L to modelRef(model, paired)))

    fun moveBlock(txn: Int, src: Int, dst: Int) = body(txn, OP_MOVE_BLOCK, m(75L to src.toLong(), 76L to dst.toLong()))

    fun beginStructural(txn: Int, slot: Int) = body(txn, OP_BEGIN_STRUCT, m(98L to slot.toLong(), 26L to 0L))

    fun deleteBlock(txn: Int, slot: Int) = body(txn, OP_DELETE_BLOCK, m(98L to slot.toLong()))

    fun addBlock(txn: Int, slot: Int, model: Int, paired: Int) = body(txn, OP_ADD_BLOCK, m(
        98L to slot.toLong(),
        99L to m(19L to 6L, 20L to m(24L to modelRef(model, paired), 9L to 1L, 10L to true)),
    ))

    /** Routes an input node ({51: source}) or an output node ({52: destination}). */
    fun setIo(txn: Int, slot: Int, input: Int?, output: Int?) = body(txn, OP_SET_IO,
        if (input != null) m(98L to slot.toLong(), 51L to input.toLong()) else m(98L to slot.toLong(), 52L to (output ?: 0).toLong()))

    /** Footswitch numbers are zero-based here (FS1 = 0). */
    fun bypassToSwitch(txn: Int, slot: Int, switch: Int) = body(txn, OP_BYPASS_TO_SWITCH, m(98L to slot.toLong(), 102L to switch.toLong()))
    fun bypassOffSwitch(txn: Int, slot: Int, switch: Int) = body(txn, OP_BYPASS_OFF_SWITCH, m(98L to slot.toLong(), 102L to switch.toLong()))
    /**
     * A block's on/off on a MIDI CC (op 37 on the bypass address {95: 5, 96: 300}, source 0, the CC in 71; the pedal then
     * reports source 8). CC 20-24 are HXtra's virtual footswitches FS6-FS10 (hxtra-editor, stomp.rs). cc 0 takes it away.
     */
    fun bypassToMidi(txn: Int, slot: Int, cc: Int) =
        body(txn, OP_ASSIGN_PARAM, m(98L to slot.toLong(), 95L to 5L, 96L to 300L, 74L to 0L, 71L to cc.toLong()))

    fun readOpen(txn: Int) = body(txn, OP_READ_OPEN, MpMap())
    fun readPrep(txn: Int) = body(txn, OP_READ_PREP, m(118L to 128L))
    fun readInfo(txn: Int) = body(txn, OP_READ_INFO, null)
    fun streamStart(txn: Int) = body(txn, OP_STREAM_START, null)

    // ---- device settings (a flat numbered namespace; ids from fretwire's protocol notes)
    fun readSetting(txn: Int, id: Int) = body(txn, OP_READ_PREP, m(118L to id.toLong()))
    fun writeSetting(txn: Int, id: Int, value: Value) = body(txn, OP_WRITE_SETTING, m(118L to id.toLong(), 119L to value.wire()))
    fun readSettings(txn: Int) = body(txn, OP_READ_SETTINGS, MpMap())

    // ---- a parameter under a controller. Sources on an HX Stomp: 0 none, 1-2 EXP, 3-7 FS1-FS5, 8 MIDI, 9 snapshots.
    private fun paramRef(slot: Int, paired: Boolean, param: Int, extra: Boolean) = listOf(
        98L to slot.toLong(), 26L to (if (paired) 1L else 0L), 28L to (if (extra) 0L else param.toLong()), 29L to !extra)
    fun assignParam(txn: Int, slot: Int, paired: Boolean, param: Int, extra: Boolean, source: Int) =
        body(txn, OP_ASSIGN_PARAM, m(*(paramRef(slot, paired, param, extra) + listOf(74L to source.toLong(), 71L to 4L, 129L to false)).toTypedArray()))
    fun assignTravel(txn: Int, max: Boolean, slot: Int, paired: Boolean, param: Int, extra: Boolean, value: Value) =
        body(txn, if (max) OP_ASSIGN_MAX else OP_ASSIGN_MIN, m(*(paramRef(slot, paired, param, extra) + listOf(119L to value.wire())).toTypedArray()))
    fun assignCc(txn: Int, slot: Int, paired: Boolean, param: Int, extra: Boolean, cc: Int) =
        body(txn, OP_ASSIGN_CC, m(*(paramRef(slot, paired, param, extra) + listOf(71L to cc.toLong())).toTypedArray()))

    // ---- footswitch type, label and LED colour (TonePush's ops 58-62; switch numbers zero-based)
    fun switchType(txn: Int, switch: Int, momentary: Boolean) = body(txn, OP_SWITCH_TYPE, m(102L to switch.toLong(), 65L to momentary))
    fun switchLabel(txn: Int, switch: Int, label: String?) =
        if (label.isNullOrEmpty()) body(txn, OP_SWITCH_LABEL_CLEAR, m(102L to switch.toLong()))
        else body(txn, OP_SWITCH_LABEL, m(102L to switch.toLong(), 109L to label))
    /** [color] is HX Edit's footswitchLED index: 1 White … 10 Pink, 11 Off; 0 (or null) is Auto. */
    fun switchColor(txn: Int, switch: Int, color: Int?) =
        if (color == null || color <= 0) body(txn, OP_SWITCH_COLOR_AUTO, m(102L to switch.toLong()))
        else body(txn, OP_SWITCH_COLOR, m(102L to switch.toLong(), 66L to color.toLong()))

    // ---- the user IR store and the favourites (browse envelope)
    fun sessionBegin(txn: Int) = body(txn, OP_SESSION_BEGIN, MpMap())
    fun sessionEnd(txn: Int) = body(txn, OP_BROWSE_OPEN, MpMap())
    fun irList(txn: Int) = body(txn, OP_IR_LIST, m(101L to 2L))
    fun irDelete(txn: Int, slot: Int) = body(txn, OP_IR_DELETE, m(112L to slot.toLong()))
    /** The name goes in a 32-byte NUL-padded field, as HX Edit sends it. */
    fun irRename(txn: Int, slot: Int, name: String): ByteArray {
        val raw = name.toByteArray(Charsets.UTF_8).let { if (it.size > 31) it.copyOf(31) else it }
        val field = String(raw.copyOf(32), Charsets.ISO_8859_1)
        return body(txn, OP_IR_RENAME, m(112L to slot.toLong(), 109L to Mp.Str16(field)))
    }
    /** The u32 word sum the device checks an IR against (little-endian, wrapping). */
    fun irChecksum(blob: ByteArray): Long {
        var sum = 0L
        var i = 0
        while (i + 3 < blob.size) {
            val w = (blob[i].toLong() and 0xFF) or ((blob[i + 1].toLong() and 0xFF) shl 8) or
                ((blob[i + 2].toLong() and 0xFF) shl 16) or ((blob[i + 3].toLong() and 0xFF) shl 24)
            sum = (sum + w) and 0xFFFF_FFFFL
            i += 4
        }
        return sum
    }

    /**
     * Op 9: one IR (2048 little-endian f32 samples) into [slot]. The declared length is fixed to
     * what is sent — data longer than the declaration wedges the pedal — so any other size is refused.
     */
    fun irUpload(txn: Int, slot: Int, name: String, blob: ByteArray): ByteArray {
        require(blob.size == IR_SAMPLES * 4) { "An IR must be $IR_SAMPLES samples" }
        val raw = name.toByteArray(Charsets.UTF_8).let { if (it.size > 31) it.copyOf(31) else it }
        return body(txn, OP_IR_UPLOAD, m(
            112L to slot.toLong(), 113L to irChecksum(blob),
            109L to Mp.Str16(String(raw.copyOf(32), Charsets.ISO_8859_1)),
            114L to 1L, 115L to 3L, 123L to false, 124L to false, 125L to 0L,
            110L to Mp.Str16(String(blob, Charsets.ISO_8859_1))))
    }

    /** Op 119: save the block in [slot] as favourite [index] (HX Edit's "Save as favorite"). */
    fun favoriteSave(txn: Int, slot: Int, index: Int, name: String) =
        body(txn, OP_FAV_SAVE, m(98L to slot.toLong(), 118L to index.toLong(), 31L to true, 109L to z(name)))

    fun favoritesList(txn: Int) = body(txn, OP_FAV_LIST, null)
    fun favoriteRead(txn: Int, index: Int) = body(txn, OP_FAV_READ, m(118L to index.toLong()))

    fun browseOpen(txn: Int) = body(txn, OP_BROWSE_OPEN, MpMap())
    fun presetsOpen(txn: Int) = body(txn, OP_PRESETS_OPEN, null)
    fun presetsStream(txn: Int, bank: Int) = body(txn, OP_PRESETS_STREAM, m(107L to bank.toLong(), 101L to 2L))
}
