package dev.agentboard.devicekey

import java.math.BigInteger
import java.security.KeyPairGenerator
import java.security.Signature
import java.security.spec.ECGenParameterSpec
import org.junit.Assert.assertArrayEquals
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

class EcdsaSignatureTest {
  @Test
  fun rawSignaturesVerifyAfterConvertingBackToDer() {
    val pair = KeyPairGenerator.getInstance("EC").run {
      initialize(ECGenParameterSpec("secp256r1"))
      generateKeyPair()
    }
    val input = "header.payload".toByteArray()
    repeat(32) {
      val der = Signature.getInstance("SHA256withECDSA").run {
        initSign(pair.private)
        update(input)
        sign()
      }
      val raw = EcdsaSignature.raw(der)
      assertEquals(64, raw.size)
      val verifier = Signature.getInstance("SHA256withECDSA").apply {
        initVerify(pair.public)
        update(input)
      }
      assertTrue(verifier.verify(der(raw)))
    }
  }

  @Test
  fun convertsShortAndSignPaddedDerIntegersToFixedWidth() {
    // r has a 0x00 sign byte (33 bytes); s is a single byte.
    val r = byteArrayOf(0) + ByteArray(32) { 0x80.toByte() }
    val der = byteArrayOf(0x30, (2 + r.size + 3).toByte(), 0x02, r.size.toByte()) + r +
      byteArrayOf(0x02, 0x01, 0x05)
    val expected = ByteArray(32) { 0x80.toByte() } + ByteArray(31) + byteArrayOf(5)
    assertArrayEquals(expected, EcdsaSignature.raw(der))
  }

  private fun der(raw: ByteArray): ByteArray {
    fun integer(bytes: ByteArray): ByteArray {
      val value = BigInteger(1, bytes).toByteArray()
      return byteArrayOf(0x02, value.size.toByte()) + value
    }
    val body = integer(raw.copyOfRange(0, 32)) + integer(raw.copyOfRange(32, 64))
    return byteArrayOf(0x30, body.size.toByte()) + body
  }
}
