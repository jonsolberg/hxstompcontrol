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

    fun readOpen(txn: Int) = body(txn, OP_READ_OPEN, MpMap())
    fun readPrep(txn: Int) = body(txn, OP_READ_PREP, m(118L to 128L))
    fun readInfo(txn: Int) = body(txn, OP_READ_INFO, null)
    fun streamStart(txn: Int) = body(txn, OP_STREAM_START, null)

    fun browseOpen(txn: Int) = body(txn, OP_BROWSE_OPEN, MpMap())
    fun presetsOpen(txn: Int) = body(txn, OP_PRESETS_OPEN, null)
    fun presetsStream(txn: Int, bank: Int) = body(txn, OP_PRESETS_STREAM, m(107L to bank.toLong(), 101L to 2L))
}
