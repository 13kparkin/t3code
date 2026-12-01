package dev.agentboard.devicekey

import java.math.BigInteger

/** Converts JCA's ECDSA output to the fixed-width form JWS uses. */
internal object EcdsaSignature {
  private const val SCALAR_BYTES = 32

  /** Converts DER `SEQUENCE { INTEGER r, INTEGER s }` to `r‖s`. */
  fun raw(der: ByteArray): ByteArray {
    var offset = 0
    fun expect(tag: Int) = require(der[offset++].toInt() == tag) { "Malformed ECDSA signature." }
    fun length(): Int {
      val first = der[offset++].toInt() and 0xff
      if (first < 0x80) return first
      var length = 0
      repeat(first and 0x7f) { length = (length shl 8) or (der[offset++].toInt() and 0xff) }
      return length
    }
    fun integer(): BigInteger {
      expect(0x02)
      val length = length()
      return BigInteger(1, der.copyOfRange(offset, offset + length)).also { offset += length }
    }
    expect(0x30)
    length()
    return scalar(integer()) + scalar(integer())
  }

  /** Big-endian and left-padded to 32 bytes, without BigInteger's sign byte. */
  fun scalar(value: BigInteger): ByteArray {
    val bytes = value.toByteArray()
    return when {
      bytes.size > SCALAR_BYTES -> bytes.copyOfRange(bytes.size - SCALAR_BYTES, bytes.size)
      else -> ByteArray(SCALAR_BYTES - bytes.size) + bytes
    }
  }
}
