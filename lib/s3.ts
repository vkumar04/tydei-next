import {
  getUploadPresignedUrl,
  getSignedUrl,
  deleteFile,
} from "@/lib/storage"

export async function generatePresignedUploadUrl(key: string, contentType: string, contentLength: number) {
  const { uploadUrl } = await getUploadPresignedUrl(key, contentType, undefined, contentLength)
  return uploadUrl
}

export async function generatePresignedDownloadUrl(key: string, downloadName?: string) {
  return getSignedUrl(key, undefined, downloadName)
}

export { deleteFile as deleteObject }
