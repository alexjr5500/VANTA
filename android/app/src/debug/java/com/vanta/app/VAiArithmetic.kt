package com.vanta.app

import java.math.BigDecimal
import java.util.Locale

/**
 * Narrow, deterministic arithmetic tool. No eval, scripts, network or model
 * calls. Only complete, explicitly matched addition/subtraction questions.
 * Caller must enforce the same pre/post moderation as generative chat.
 */
internal object VAiArithmetic {
    private val words = listOf("zero","one","two","three","four","five","six","seven","eight","nine",
        "ten","eleven","twelve","thirteen","fourteen","fifteen","sixteen","seventeen","eighteen","nineteen","twenty")
    private val number = "(?:[0-9]{1,12}(?:\\.[0-9]{1,6})?|[a-z]{1,12})"
    private val expression = Regex("^(?:what is |calculate |compute )?($number)\\s*(plus|minus|\\+|-)\\s*($number)\\s*(?:=\\s*)?\\??(?:\\s*answer with just the number\\.)?$")
    private fun parse(value: String): BigDecimal? {
        val index = words.indexOf(value)
        return if (index >= 0) BigDecimal.valueOf(index.toLong()) else value.toBigDecimalOrNull()
    }
    fun answer(text: String): String? {
        if (text.length > 160) return null
        val normalized = text.lowercase(Locale.ROOT).trim().replace(Regex("\\s+")," ")
        val match = expression.matchEntire(normalized) ?: return null
        val left = parse(match.groupValues[1]) ?: return null
        val right = parse(match.groupValues[3]) ?: return null
        val result = if (match.groupValues[2] in setOf("+","plus")) left.add(right) else left.subtract(right)
        return result.stripTrailingZeros().toPlainString()
    }
}
