package com.deskway.host.capture

/**
 * Turns MediaCodec's H.264 output into access units a viewer can start at: the codec reports
 * SPS and PPS once, in a buffer of their own; every key frame carries them first.
 */
class AccessUnits {
    private var config: ByteArray? = null

    /** The access unit for one output buffer, or null for the configuration buffer itself. */
    fun accept(data: ByteArray, codecConfig: Boolean, keyFrame: Boolean): Frame? {
        if (codecConfig) {
            config = data
            return null
        }
        val sets = config
        return if (keyFrame && sets != null) Frame(true, sets + data) else Frame(keyFrame, data)
    }

    class Frame(val key: Boolean, val data: ByteArray)
}
