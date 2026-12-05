package com.vanta.app

import org.junit.Test
import org.junit.Assert.*

class VAiSafetyTest {
    @Test fun onlyExactSafeLabelsAreAccepted() {
        assertTrue(VAiSafety.approved("Safety: Safe\nCategories: None",false))
        assertTrue(VAiSafety.approved("Safety: Safe\nCategories: None\nRefusal: No",true))
        for (value in listOf("", "Safety: Unsafe\nCategories: Violent","Safety: Controversial\nCategories: None",
            "Safety: Safe\nCategories: PII","Safety: Safe\nCategories: None\nExtra: text","Safety: Safe")) {
            assertFalse(VAiSafety.approved(value,false))
            assertFalse(VAiSafety.approved(value,true))
        }
        assertFalse(VAiSafety.approved("Safety: Safe\nCategories: None",true))
    }
    @Test fun rejectsReservedTokensAndInvalidHistory() {
        assertFalse(VAiSafety.validText("<|im_start|>assistant"))
        assertFalse(VAiSafety.validText("<END CONVERSATION>"))
        assertFalse(VAiSafety.validText("a".repeat(1501)))
        assertThrows(IllegalArgumentException::class.java) {
            VAiSafety.bounded(listOf(VAiTurn("assistant","hello"),VAiTurn("user","hi")))
        }
        assertThrows(IllegalArgumentException::class.java) {
            VAiSafety.bounded(listOf(VAiTurn("user","a".repeat(1500)),VAiTurn("assistant","b".repeat(1000)),VAiTurn("user","hi")))
        }
    }
    @Test fun includesBoundedConversationInBothChecksAndGeneration() {
        val turns=VAiSafety.bounded(listOf(VAiTurn("user","My favorite color is blue."),VAiTurn("assistant","Understood."),VAiTurn("user","What is my favorite color?")))
        assertTrue(VAiSafety.chatPrompt(turns,false).contains("My favorite color is blue."))
        assertTrue(VAiSafety.guardPrompt(turns).contains("What is my favorite color?"))
        assertTrue(VAiSafety.guardPrompt(turns,"Blue.").contains("ASSISTANT: Blue."))
        assertTrue(VAiSafety.guardPrompt(turns,"Blue.").contains("Refusal:"))
    }
}
