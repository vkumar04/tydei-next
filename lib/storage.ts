import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
  HeadObjectCommand,
} from "@aws-sdk/client-s3"
import { createHash } from "node:crypto"
import { getSignedUrl as awsGetSignedUrl } from "@aws-sdk/s3-request-presigner"

const s3 = new S3Client({
  region: process.env.S3_REGION ?? "auto",
  endpoint: process.env.S3_ENDPOINT,
  credentials: {
    accessKeyId: process.env.S3_ACCESS_KEY_ID!,
    secretAccessKey: process.env.S3_SECRET_ACCESS_KEY!,
  },
  forcePathStyle: true,
})

const BUCKET = process.env.S3_BUCKET ?? "embedded-envelope-qi3ly1z"

export async function uploadFile(
  key: string,
  body: Buffer | Uint8Array,
  contentType: string
) {
  const command = new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    Body: body,
    ContentType: contentType,
  })
  await s3.send(command)
  return { key }
}

export async function storedFileMatches(key: string, body: Uint8Array): Promise<boolean> {
  try {
    const head = await s3.send(new HeadObjectCommand({ Bucket: BUCKET, Key: key }))
    if (head.ContentLength !== body.byteLength) return false
    const etag = (head.ETag ?? "").replace(/^W\//, "").replace(/"/g, "").toLowerCase()
    return etag === createHash("md5").update(body).digest("hex")
  } catch {
    return false
  }
}

export async function getSignedUrl(
  key: string,
  expiresIn = 900,
  downloadName?: string,
) {
  const command = new GetObjectCommand({
    Bucket: BUCKET,
    Key: key,
    ...(downloadName
      ? {
          ResponseContentDisposition: `attachment; filename="${downloadName
            .replace(/[^\x20-\x7e]/g, "_")
            .replace(/["\\]/g, "_")}"; filename*=UTF-8''${encodeURIComponent(downloadName)}`,
        }
      : {}),
  })
  return awsGetSignedUrl(s3, command, { expiresIn })
}

export async function deleteFile(key: string) {
  await s3.send(new DeleteObjectCommand({ Bucket: BUCKET, Key: key }))
}

export async function getUploadPresignedUrl(
  key: string,
  contentType: string,
  expiresIn = 300,
  contentLength?: number
) {
  const command = new PutObjectCommand({
    Bucket: BUCKET,
    Key: key,
    ContentType: contentType,
    ...(contentLength != null ? { ContentLength: contentLength } : {}),
  })
  const uploadUrl = await awsGetSignedUrl(s3, command, { expiresIn })
  return { uploadUrl, key }
}
