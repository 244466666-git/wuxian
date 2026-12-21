import { safeStorage } from 'electron'
import type { SecretCodec } from '../core/providers'

export function createSecretCodec(): SecretCodec {
  return {
    encrypt(plain: string): string {
      if (!safeStorage.isEncryptionAvailable()) {
        throw new Error(
          '系统安全存储不可用，无法保存 API Key。请检查系统凭据服务（Windows 凭据管理器 / macOS 钥匙串 / Linux 密钥环，如 gnome-keyring 或 KWallet）后重试。'
        )
      }
      return `v1:${safeStorage.encryptString(plain).toString('base64')}`
    },
    decrypt(cipher: string): string {
      if (!cipher.startsWith('v1:')) throw new Error('无法识别的密钥格式。')
      return safeStorage.decryptString(Buffer.from(cipher.slice(3), 'base64'))
    }
  }
}
