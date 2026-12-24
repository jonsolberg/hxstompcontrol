/*
 * HX Stomp Control
 * Copyright (C) 2026 Jon Solberg
 * SPDX-License-Identifier: GPL-3.0-or-later
 *
 * Reading the pedal's replies, pushes and preset stream, after fretwire's documentation of the
 * format (https://github.com/john-baxter-dev/fretwire, MIT).
 */
package se.jonsolberg.hxstomp.live

object Parse {
    class StreamException(msg: String) : Exception(msg)

    /** A typed value as JSON: ["f", 0.5], ["i", 3] or ["b", true]. */
    fun typed(v: Any?): List<Any?>? = when (v) {
        is Float -> listOf("f", v)
        is Double -> listOf("f", v.toFloat())
        is Long -> listOf("i", v)
        is Boolean -> listOf("b", v)
        else -> null
    }

    /** The declared size of a reassembled stream: u32 LE at 4..8, plus the 8-byte prefix. */
    fun declaredLength(chunk0: ByteArray): Int? {
        if (chunk0.size < 8) return null
        var len = 0L
        for (i in 0 until 4) len = len or ((chunk0[4 + i].toLong() and 0xFF) shl (8 * i))
        val total = len + 8
        return if (total > 8 && total <= (1 shl 20)) total.toInt() else null
    }

    /** The payload (key 104) of a complete reply. */
    fun payload(reply: ByteArray): Any? {
        val root = Mp.locateRoot(reply, 32) { Mp.get(it, 102) != null } ?: Mp.locateRoot(reply, 32) ?: return null
        return Mp.get(root, 104)
    }

    /** IR directory entries: {112 slot, 109 name, 114/115 length}. Empty slots are left out. */
    fun irDirectory(p: Any?): List<Map<String, Any?>> = (p as? List<*>)?.mapNotNull { e ->
        val slot = Mp.long(Mp.get(e, 112)) ?: return@mapNotNull null
        val mul = Mp.long(Mp.get(e, 114)) ?: 1L
        if (mul == 0L) return@mapNotNull null
        mapOf("slot" to slot, "name" to (Mp.text(Mp.get(e, 109)) ?: ""), "md5" to Mp.text(Mp.get(e, 104))?.lowercase())
    } ?: emptyList()

    /** The favourites list: {118 index, 64 model, 105 cab (65535 none), 109 name}. */
    fun favorites(p: Any?): List<Map<String, Any?>> = (p as? List<*>)?.mapNotNull { e ->
        val index = Mp.long(Mp.get(e, 118)) ?: return@mapNotNull null
        mapOf("index" to index, "model" to Mp.long(Mp.get(e, 64)),
            "paired" to Mp.long(Mp.get(e, 105))?.takeIf { it in 0..65534 }, "name" to (Mp.text(Mp.get(e, 109)) ?: ""))
    } ?: emptyList()

    data class Info(val bank: Long, val index: Long, val name: String, val snapshot: Long?) {
        fun json() = mapOf("bank" to bank, "index" to index, "name" to name, "snapshot" to snapshot)
    }

    /** The reply to read-info: {104: {107 bank, 108 index, 109 name, 92 snapshot}}. */
    fun presetInfo(reply: ByteArray): Info? {
        val root = Mp.locateRoot(reply, 32) { Mp.get(Mp.get(it, 104), 108) != null } ?: return null
        val p = Mp.get(root, 104)
        val index = Mp.long(Mp.get(p, 108)) ?: return null
        return Info(Mp.long(Mp.get(p, 107)) ?: 0, index, Mp.text(Mp.get(p, 109)) ?: "", Mp.long(Mp.get(p, 92)))
    }

    /** A preset listing: {104: [{key: {109: name}}, …]}, numbered by position. */
    fun presetList(stream: ByteArray): List<Pair<Int, String>> {
        val root = Mp.locateRoot(stream, 32) { Mp.get(it, 104) is List<*> }
            ?: run {
                Wire.rejection(stream)?.let { throw StreamException("The pedal refused to list the presets (code ${it.second})") }
                throw StreamException("The preset list didn't decode")
            }
        return (Mp.get(root, 104) as List<*>).mapIndexedNotNull { pos, e ->
            val inner = (e as? MpMap)?.entries?.firstOrNull()?.second ?: return@mapIndexedNotNull null
            pos to (Mp.text(Mp.get(inner, 109)) ?: "")
        }
    }

    // ------------------------------------------------------------------ the preset document

    /** Turns a reassembled current-preset stream into JSON for the web UI. */
    fun preset(stream: ByteArray): String {
        val root = Mp.locateRoot(stream, 32) { Mp.bytes(Mp.get(it, 104)) != null }
            ?: run {
                Wire.rejection(stream)?.let { throw StreamException("The pedal refused to send the preset (code ${it.second})") }
                throw StreamException("The preset didn't decode")
            }
        val blob = Mp.bytes(Mp.get(root, 104))!!
        val (seq, _) = Mp.readSequence(blob, 3)
        if (Mp.text(seq.getOrNull(0)) != "l6-helix") throw StreamException("Not a preset (no l6-helix header)")
        val p = seq.getOrNull(2) as? MpMap ?: throw StreamException("The preset has no body")

        val device = Mp.get(p, 7)
        val model = Mp.text(Mp.get(device, 36))

        // The footswitch layout (3 → 8): one list of nodes per footswitch position.
        val switches = ArrayList<List<Map<String, Any?>>>()
        val bySlot = HashMap<Long, Map<String, Any?>>()
        // A block's on/off on a MIDI CC (HXtra's FS6-FS10 are CC 20-24): an item with no parameter in the MIDI list of the controller table (4).
        val bypassCc = HashMap<Long, Long>()
        (Mp.get(p, 4) as? List<*>)?.forEachIndexed { source, items ->
            (items as? List<*>)?.forEach { item ->
                val e = Mp.get(item, 1) ?: item
                if (Mp.get(e, 6) != null) return@forEach
                val src = Mp.long(Mp.get(e, 0)) ?: source.toLong()
                val slot = Mp.long(Mp.get(e, 5)); val cc = Mp.long(Mp.get(e, 1))
                if (src == 8L && slot != null && cc != null) bypassCc[slot] = cc
            }
        }
        (Mp.get(Mp.get(p, 3), 8) as? List<*>)?.forEachIndexed { pos, nodes ->
            val list = ArrayList<Map<String, Any?>>()
            (nodes as? List<*>)?.forEach { node ->
                val mdl = Mp.get(node, 11) ?: return@forEach
                val name = Mp.text(Mp.get(mdl, 5)) ?: return@forEach
                val labelled = Mp.bool(Mp.get(node, 13)) == true
                val colored = Mp.bool(Mp.get(node, 15)) == true
                val entry = mapOf(
                    "fs" to pos + 1,
                    "slot" to Mp.long(Mp.get(mdl, 8)),
                    "kind" to Mp.long(Mp.get(mdl, 0)), // 1 block bypass, 2 controller
                    "name" to name,
                    "label" to (if (labelled) Mp.text(Mp.get(node, 14))?.takeIf { it.isNotEmpty() } else null),
                    "color" to (if (colored) Mp.long(Mp.get(node, 16)) else null),
                    "momentary" to (Mp.bool(Mp.get(node, 12)) == true),
                )
                list.add(entry)
                val s = entry["slot"] as Long?
                if (s != null && entry["kind"] != 2L && !bySlot.containsKey(s)) bySlot[s] = entry
            }
            switches.add(list)
        }

        // DSP groups 0 and 1 (the HX Stomp has one): {21 split, 22 [20 slots]}.
        val dsps = ArrayList<Map<String, Any?>>()
        for (dsp in 0..1) {
            val group = Mp.get(p, dsp.toLong()) ?: continue
            val slots = Mp.get(group, 22) as? List<*> ?: continue
            val kinds = slots.map { Mp.long(Mp.get(it, 19)) ?: -1L }
            val splitIdx = kinds.indexOf(2L).takeIf { it >= 0 }
            val mixerIdx = kinds.indexOf(3L).takeIf { it >= 0 }
            val out = ArrayList<Map<String, Any?>>()
            slots.forEachIndexed { index, s ->
                val kind = kinds[index]
                val c = Mp.get(s, 20)
                val wire = dsp * 20L + index
                val m = LinkedHashMap<String, Any?>()
                m["slot"] = wire
                m["index"] = index
                m["kind"] = kind
                m["row"] = if (splitIdx != null && index > splitIdx) 1 else 0
                fun params(holder: Any?, key: Long): List<Any?> =
                    (Mp.get(Mp.get(holder, key), 4) as? List<*>)?.mapNotNull { typed(it) } ?: emptyList()
                when (kind) {
                    6L -> {
                        val ref = Mp.get(c, 24)
                        m["model"] = Mp.long(Mp.get(ref, 25))
                        m["paired"] = Mp.long(Mp.get(ref, 26))?.takeIf { it in 0..0xFFFF }
                        m["on"] = Mp.bool(Mp.get(c, 10))
                        m["params"] = params(c, 11)
                        m["pparams"] = params(c, 12)
                    }
                    7L -> { // looper: model at 8, params at 7 → 4
                        m["model"] = Mp.long(Mp.get(c, 8))
                        m["on"] = Mp.bool(Mp.get(c, 10))
                        m["params"] = params(c, 7)
                        m["pparams"] = emptyList<Any?>()
                    }
                    2L, 3L -> { // split / mixer: the node's own model and params sit one map down
                        val holder = (c as? MpMap)?.entries?.map { it.second }?.firstOrNull { Mp.get(it, 8) != null }
                        m["model"] = Mp.long(Mp.get(holder, 8))
                        m["params"] = params(holder, 7)
                        m["col"] = Mp.long(Mp.get(holder, 13))   // its column along path A, when split
                        m["active"] = Mp.bool(Mp.get(c, 18))
                    }
                    0L, 1L -> {
                        m["params"] = params(c, 7)
                        if (kind == 0L) m["source"] = Mp.long(Mp.get(c, 5)) // input: 1 Main L/R, 4 Return L/R, 6 USB 5/6
                    }
                }
                if (kind == 6L || kind == 7L) {
                    val fs = bySlot[wire]
                    m["fs"] = fs?.get("fs") ?: 0
                    m["label"] = fs?.get("label")
                    m["color"] = fs?.get("color")
                    m["momentary"] = fs?.get("momentary") ?: false
                    m["fsName"] = fs?.get("name") // the pedal's own model name, if it's on a switch
                    bypassCc[wire]?.let { m["fsCc"] = it }
                }
                out.add(m)
            }
            dsps.add(mapOf(
                "dsp" to dsp,
                "split" to ((Mp.long(Mp.get(group, 21)) ?: 0L) != 0L),
                "splitIndex" to splitIdx,
                "mixerIndex" to mixerIdx,
                "slots" to out,
            ))
        }

        // Snapshots (10): names at 10 → [i] → 4; the active one at 6 on an HX Stomp (P33), else 8.
        val snaps = Mp.get(p, 10)
        val active = Mp.long(Mp.get(snaps, if (model == "P33") 6L else 8L))
        val names = (Mp.get(snaps, 10) as? List<*>)?.mapNotNull { Mp.text(Mp.get(it, 4)) } ?: emptyList()

        // Per-preset settings (5): the same ids as the device settings (16 tempo, 30 In-Z, 134 Gtr Pad).
        val settings = LinkedHashMap<String, Any?>()
        (Mp.get(p, 5) as? MpMap)?.entries?.forEach { (k, v) -> if (k is Long) typed(v)?.let { settings[k.toString()] = it } }

        // Parameter controllers (4): one list per source; each item {1: {0 source, 2 min, 3 max, 5 slot, 6 {28 cab, 29 param}}}.
        val ctl = ArrayList<Map<String, Any?>>()
        (Mp.get(p, 4) as? List<*>)?.forEachIndexed { source, items ->
            (items as? List<*>)?.forEach { item ->
                val e = Mp.get(item, 1) ?: item
                val ref = Mp.get(e, 6) ?: return@forEach   // no parameter: an EXP bypass, shown by the block itself
                ctl.add(mapOf(
                    "source" to (Mp.long(Mp.get(e, 0)) ?: source.toLong()),
                    "slot" to Mp.long(Mp.get(e, 5)),
                    "paired" to (Mp.long(Mp.get(ref, 28)) == 1L),
                    "param" to Mp.long(Mp.get(ref, 29)),
                    "cc" to Mp.long(Mp.get(e, 1)),
                    "min" to typed(Mp.get(e, 2)),
                    "max" to typed(Mp.get(e, 3)),
                ))
            }
        }

        val focus = Mp.get(p, 6)
        return Json.of(mapOf(
            "settings" to settings,
            "ctl" to ctl,
            "device" to model,
            "build" to Mp.text(Mp.get(device, 37)),
            "dsps" to dsps,
            "switches" to switches,
            "snapshot" to active,
            "snapshots" to names,
            "focus" to Mp.long(Mp.get(focus, 98)),
        ))
    }

    // ------------------------------------------------------------------ status pushes

    /**
     * A notification from the pedal as JSON, or null for nothing worth telling the UI.
     * Root {105: type, 106: payload}.
     */
    fun push(body: ByteArray): Map<String, Any?>? {
        val root = Mp.locateRoot(body, 16) { Mp.get(it, 105) != null } ?: return null
        val type = Mp.long(Mp.get(root, 105)) ?: return null
        val payload = Mp.get(root, 106) ?: return null

        Mp.long(Mp.get(payload, 92))?.let { return mapOf("type" to "snapshot", "index" to it) }
        if (type == 22L && (payload as? MpMap)?.has(106) == true && Mp.get(payload, 106) == null) return null // idle mirror
        val inner = Mp.get(payload, 106) ?: payload
        if (type == 22L && Mp.long(Mp.get(payload, 121)) == 25L) {
            val id = Mp.long(Mp.get(inner, 118))
            val v = typed(Mp.get(inner, 119))
            if (id != null && v != null) return mapOf("type" to "setting", "id" to id, "value" to v)
        }
        val slot = Mp.long(Mp.get(inner, 98))
        val enabled = Mp.bool(Mp.get(inner, 59))
        if (slot != null && enabled != null) return mapOf("type" to "bypass", "slot" to slot, "on" to enabled)
        Mp.long(Mp.get(inner, 108))?.let { return mapOf("type" to "preset", "index" to it) }
        val param = Mp.long(Mp.get(inner, 28))
        val value = typed(Mp.get(inner, 119))
        if (slot != null && param != null && value != null) return mapOf(
            "type" to "param", "slot" to slot, "param" to param, "value" to value,
            "extra" to (Mp.bool(Mp.get(inner, 29)) == false),
            "paired" to (Mp.long(Mp.get(inner, 26)) == 1L),
        )
        if (type == 39L && slot != null) return mapOf("type" to "selected", "slot" to slot, "paired" to (Mp.long(Mp.get(inner, 26)) == 1L))
        return mapOf("type" to "other", "code" to type)
    }
}
