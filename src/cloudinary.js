import { Platform } from 'react-native';
import { CLOUDINARY_CLOUD_NAME, CLOUDINARY_UPLOAD_PRESET } from './config/cloudinary';

export async function uploadProfileImage(asset) {
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_UPLOAD_PRESET) {
    throw new Error('Cloudinary image uploads are not configured');
  }

  const formData = new FormData();
  if (Platform.OS === 'web') {
    if (!asset.file) throw new Error('The selected image could not be read by the browser');
    formData.append('file', asset.file);
  } else {
    formData.append('file', {
      uri: asset.uri,
      name: asset.fileName || `profile-${Date.now()}.jpg`,
      type: asset.mimeType || 'image/jpeg',
    });
  }
  formData.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);
  formData.append('folder', 'jangi/profiles');

  const response = await fetch(`https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/image/upload`, {
    method: 'POST',
    body: formData,
  });
  const result = await response.json().catch(() => null);
  if (!response.ok || typeof result?.secure_url !== 'string') {
    throw new Error(result?.error?.message || 'Cloudinary could not upload this profile image');
  }
  return result.secure_url;
}
