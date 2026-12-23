package com.deskway.host.control

import org.junit.Assert.assertEquals
import org.junit.Test

class TextEditTest {
    @Test
    fun typesAtTheCursorAndOverTheSelection() {
        assertEquals(TextEdit("ab你好c", 4, 4), TextEdit("abc", 2, 2).insert("你好"))
        assertEquals(TextEdit("aXd", 2, 2), TextEdit("abcd", 1, 3).insert("X"))
    }

    @Test
    fun backspaceAndDeleteTakeWholeCharacters() {
        val emoji = "a\uD83D\uDE00b"
        assertEquals(TextEdit("ab", 1, 1), TextEdit(emoji, 3, 3).backspace())
        assertEquals(TextEdit("ab", 1, 1), TextEdit(emoji, 1, 1).delete())
        assertEquals(TextEdit("ad", 1, 1), TextEdit("abcd", 1, 3).backspace())
        assertEquals(TextEdit("ad", 1, 1), TextEdit("abcd", 1, 3).delete())
        assertEquals(TextEdit("ab", 0, 0), TextEdit("ab", 0, 0).backspace())
        assertEquals(TextEdit("ab", 2, 2), TextEdit("ab", 2, 2).delete())
    }

    @Test
    fun theCursorMovesByWholeCharactersAndToTheEndsOfASelection() {
        fun moves(text: String, start: Int, end: Int) = TextEdit(text, start, end).let { it.left() to it.right() }
        assertEquals(1 to 4, moves("a\uD83D\uDE00b", 3, 3))
        assertEquals(0 to 3, moves("a\uD83D\uDE00b", 1, 1))
        assertEquals(1 to 2, moves("abc", 1, 2))
        assertEquals(0 to 0, moves("", 0, 0))
    }

    @Test
    fun anUnreportedSelectionPutsTheCursorAtTheEnd() {
        assertEquals(TextEdit("abc", 3, 3), TextEdit.clamped("abc", -1, -1))
        assertEquals(TextEdit("abc", 1, 2), TextEdit.clamped("abc", 2, 1))
        assertEquals(TextEdit("abc", 3, 3), TextEdit.clamped("abc", 1, 9))
    }
}
