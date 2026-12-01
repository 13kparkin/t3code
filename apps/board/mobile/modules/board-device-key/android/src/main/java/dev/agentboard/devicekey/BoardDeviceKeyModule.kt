package dev.agentboard.devicekey

import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.Signature
import java.security.interfaces.ECPublicKey
import java.security.spec.ECGenParameterSpec

/** The phone's P-256 session key. It lives in the Android Keystore and never leaves it. */
class BoardDeviceKeyModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("BoardDeviceKey")

    AsyncFunction("publicKey") {
      val point = (keyStore().getCertificate(ALIAS)?.publicKey ?: generate()) as ECPublicKey
      byteArrayOf(0x04) + EcdsaSignature.scalar(point.w.affineX) +
        EcdsaSignature.scalar(point.w.affineY)
    }

    AsyncFunction("sign") { input: ByteArray ->
      val key = keyStore().getKey(ALIAS, null) as PrivateKey? ?: error("The device key is missing.")
      val der = Signature.getInstance("SHA256withECDSA").run {
        initSign(key)
        update(input)
        sign()
      }
      EcdsaSignature.raw(der)
    }
  }

  private fun keyStore() = KeyStore.getInstance(PROVIDER).apply { load(null) }

  private fun generate() = KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, PROVIDER).run {
    initialize(
      KeyGenParameterSpec.Builder(ALIAS, KeyProperties.PURPOSE_SIGN)
        .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
        .setDigests(KeyProperties.DIGEST_SHA256)
        .build(),
    )
    generateKeyPair().public
  }

  private companion object {
    const val PROVIDER = "AndroidKeyStore"
    const val ALIAS = "agentboard.session-key"
  }
}
