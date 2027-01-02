package com.dmsregem.regem_mister

import android.os.Build
import android.security.keystore.KeyGenParameterSpec
import android.security.keystore.KeyProperties
import android.util.Base64
import java.security.KeyPairGenerator
import java.security.KeyStore
import java.security.PrivateKey
import java.security.ProviderException
import java.security.Signature
import java.security.spec.ECGenParameterSpec

/**
 * A CHAVE DESTE CELULAR (canal `regem/chave`): um par EC P-256 criado e guardado no cofre de chaves do Android. A parte secreta nunca sai
 * dele: o app só recebe a pública (SPKI em base64) e a assinatura (SHA256withECDSA, DER em base64) do texto que o Regem mandou assinar.
 */
class ChaveDoAparelho {
    private fun cofre(): KeyStore = KeyStore.getInstance(COFRE).apply { load(null) }

    /** A pública da chave que já existe; null quando não há nenhuma. */
    fun publica(): String? = cofre().getCertificate(APELIDO)?.publicKey?.encoded?.let(::base64)

    /** Cria a chave (a de antes, se houver, é trocada) e devolve a pública. */
    fun criar(): String {
        apagar()
        // O chip separado (StrongBox) quando o celular tem; sem ele, ou se ele recusar, a área protegida comum.
        val noChip = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P && tentar(chip = true)
        if (!noChip) gerar(chip = false)
        return publica() ?: throw IllegalStateException("sem chave")
    }

    private fun tentar(chip: Boolean): Boolean =
        try {
            gerar(chip)
            true
        } catch (_: ProviderException) { // a StrongBoxUnavailableException é uma delas
            false
        }

    private fun gerar(chip: Boolean) {
        val regra = KeyGenParameterSpec.Builder(APELIDO, KeyProperties.PURPOSE_SIGN)
            .setAlgorithmParameterSpec(ECGenParameterSpec("secp256r1"))
            .setDigests(KeyProperties.DIGEST_SHA256)
        if (chip && Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) regra.setIsStrongBoxBacked(true)
        KeyPairGenerator.getInstance(KeyProperties.KEY_ALGORITHM_EC, COFRE).apply { initialize(regra.build()) }.generateKeyPair()
    }

    fun assinar(texto: String): String {
        val secreta = cofre().getKey(APELIDO, null) as? PrivateKey ?: throw IllegalStateException("sem chave")
        val assinatura = Signature.getInstance("SHA256withECDSA").run {
            initSign(secreta)
            update(texto.toByteArray(Charsets.UTF_8))
            sign()
        }
        return base64(assinatura)
    }

    fun apagar() {
        cofre().run { if (containsAlias(APELIDO)) deleteEntry(APELIDO) }
    }

    private fun base64(b: ByteArray): String = Base64.encodeToString(b, Base64.NO_WRAP)

    private companion object {
        const val COFRE = "AndroidKeyStore"
        const val APELIDO = "regem_mister_aparelho"
    }
}
