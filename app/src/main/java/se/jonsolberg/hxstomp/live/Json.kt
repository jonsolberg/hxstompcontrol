/*
 * HX Stomp Control
 * Copyright (C) 2026 Jon Solberg
 * SPDX-License-Identifier: GPL-3.0-or-later
 */
package se.jonsolberg.hxstomp.live

/** A tiny JSON writer (org.json isn't available in plain JVM unit tests). */
object Json {
    fun str(s: String): String {
        val b = StringBuilder(s.length + 2).append('"')
        for (c in s) when {
            c == '"' -> b.append("\\\"")
            c == '\\' -> b.append("\\\\")
            c == '\n' -> b.append("\\n")
            c == '\r' -> b.append("\\r")
            c == '\t' -> b.append("\\t")
            c < ' ' || c == '\u2028' || c == '\u2029' -> b.append("\\u%04x".format(c.code))
            else -> b.append(c)
        }
        return b.append('"').toString()
    }

    fun of(v: Any?): String = when (v) {
        null -> "null"
        is String -> str(v)
        is Boolean -> v.toString()
        is Float -> if (v.isFinite()) num(v.toDouble(), true) else "null"
        is Double -> if (v.isFinite()) num(v, false) else "null"
        is Number -> v.toString()
        is Map<*, *> -> v.entries.joinToString(",", "{", "}") { str(it.key.toString()) + ":" + of(it.value) }
        is List<*> -> v.joinToString(",", "[", "]") { of(it) }
        is Raw -> v.json
        else -> str(v.toString())
    }

    /** Pre-rendered JSON. */
    class Raw(val json: String)

    private fun num(d: Double, f32: Boolean): String {
        if (d == Math.rint(d) && kotlin.math.abs(d) < 1e15) return d.toLong().toString()
        // A float32 printed with its own shortest form (0.7f, not 0.699999988079071).
        return if (f32) d.toFloat().toString().let { if (it.contains('E')) d.toString() else it } else d.toString()
    }
}
