export const CLOUDINARY_CLOUD_NAME = 'nrojg3ii';
export const CLOUDINARY_UPLOAD_PRESET = 'ml_default';
export const CLOUDINARY_UPLOAD_URL = `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`;

interface CloudinaryUploadResponse {
  secure_url?: unknown;
  url?: unknown;
  error?: {
    message?: unknown;
  };
}

/**
 * Mengupload file gambar ke Cloudinary (unsigned upload preset `ml_default`)
 * dan mengembalikan URL `secure_url` hasil upload.
 */
export async function uploadToCloudinary(file: File): Promise<string> {
  if (!file) {
    throw new Error('File foto tidak ditemukan.');
  }
  if (file.type && !file.type.startsWith('image/')) {
    throw new Error('Format file tidak valid. Pilih file gambar (JPG, PNG, WebP).');
  }

  const formData = new FormData();
  formData.append('file', file);
  formData.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);

  let response: Response;
  try {
    response = await fetch(CLOUDINARY_UPLOAD_URL, {
      method: 'POST',
      body: formData,
    });
  } catch {
    throw new Error(
      'Gagal terhubung ke server upload foto Cloudinary. Periksa koneksi internet Anda.'
    );
  }

  const data = (await response.json().catch(() => ({}))) as CloudinaryUploadResponse;

  if (!response.ok) {
    const cloudErrMsg =
      typeof data?.error?.message === 'string' && data.error.message.trim()
        ? data.error.message.trim()
        : `HTTP ${response.status}`;
    throw new Error(`Upload foto ke Cloudinary gagal (${cloudErrMsg}).`);
  }

  const secureUrl =
    typeof data?.secure_url === 'string' ? data.secure_url.trim() : '';

  if (!secureUrl || !secureUrl.startsWith('https://')) {
    throw new Error(
      'Upload foto ke Cloudinary gagal: URL foto (secure_url) tidak diterima.'
    );
  }

  return secureUrl;
}
