import { Platform } from 'react-native';
import { CLOUDINARY_CLOUD_NAME, CLOUDINARY_UPLOAD_PRESET } from './config/cloudinary';

function uploadCloudinaryAsset(asset, { resourceType, folder, label, onProgress, browserError, defaultExtension, defaultMimeType }) {
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_UPLOAD_PRESET) {
    throw new Error('Cloudinary uploads are not configured');
  }

  const formData = new FormData();
  if (Platform.OS === 'web') {
    if (!asset.file) throw new Error(browserError || `The selected ${label} could not be read by the browser`);
    formData.append('file', asset.file);
  } else {
    formData.append('file', {
      uri: asset.uri,
      name: asset.fileName || asset.name || `${label.replace(/\s+/g, '-')}-${Date.now()}.${defaultExtension || (resourceType === 'video' ? 'mp4' : 'jpg')}`,
      type: asset.mimeType || asset.file?.type || defaultMimeType || `${resourceType}/${resourceType === 'video' ? 'mp4' : 'jpeg'}`,
    });
  }
  formData.append('upload_preset', CLOUDINARY_UPLOAD_PRESET);
  formData.append('folder', folder);

  return new Promise((resolve, reject) => {
    const request = new XMLHttpRequest();
    request.open('POST', `https://api.cloudinary.com/v1_1/${CLOUDINARY_CLOUD_NAME}/${resourceType}/upload`);
    request.timeout = 300000;
    if (onProgress && request.upload) {
      request.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress(Math.round((event.loaded / event.total) * 100));
      };
    }
    request.onload = () => {
      let result;
      try {
        result = JSON.parse(request.responseText);
      } catch {
        reject(new Error(`Cloudinary returned an invalid response while uploading ${label} (HTTP ${request.status})`));
        return;
      }
      if (request.status < 200 || request.status >= 300 || typeof result?.secure_url !== 'string') {
        reject(new Error(result?.error?.message || `Cloudinary upload failed (HTTP ${request.status})`));
        return;
      }
      resolve(result);
    };
    request.onerror = () => reject(new Error(`Network error while uploading ${label}`));
    request.ontimeout = () => reject(new Error(`Upload of ${label} timed out`));
    request.send(formData);
  });
}

export async function uploadProfileImage(asset) {
  if (!CLOUDINARY_CLOUD_NAME || !CLOUDINARY_UPLOAD_PRESET) {
    throw new Error('Cloudinary image uploads are not configured');
  }
  const result = await uploadCloudinaryAsset(asset, {
    resourceType: 'image',
    folder: 'jangi/profiles',
    label: 'profile picture',
    browserError: 'The selected image could not be read by the browser',
  });
  return result.secure_url;
}

function getVideoThumbnailUrl(url) {
  return url
    .replace('/video/upload/', '/video/upload/so_0,w_900,h_1000,c_fill,f_jpg/')
    .replace(/\.[^/.?#]+(?=[?#]|$)/, '.jpg');
}

async function uploadMemberMedia(asset, onProgress, folder, label) {
  const mediaType = asset.type === 'video' || asset.mimeType?.startsWith('video/')
    ? 'video'
    : asset.type === 'image' || asset.mimeType?.startsWith('image/')
      ? 'image'
      : null;
  if (!mediaType) throw new Error('Choose an image or video to share');

  const result = await uploadCloudinaryAsset(asset, {
    resourceType: mediaType,
    folder,
    label,
    onProgress,
  });
  if (result.resource_type !== mediaType) {
    throw new Error('Cloudinary returned a different media type than the selected file');
  }
  return {
    mediaUrl: result.secure_url,
    mediaType,
    ...(mediaType === 'video' ? { thumbnailUrl: getVideoThumbnailUrl(result.secure_url) } : {}),
  };
}

export async function uploadGalleryMedia(asset, onProgress) {
  return uploadMemberMedia(asset, onProgress, 'jangi/gallery', 'gallery media');
}

export async function uploadChatMedia(asset, onProgress) {
  return uploadMemberMedia(asset, onProgress, 'jangi/chat', 'chat media');
}

export async function uploadGalleryAudio(asset, onProgress) {
  const mimeType = asset.mimeType || asset.file?.type || '';
  const fileName = asset.name || asset.fileName || '';
  if (!mimeType.startsWith('audio/') && !/\.(mp3|m4a|aac|wav|ogg|flac)$/i.test(fileName)) {
    throw new Error('Choose an MP3, M4A, AAC, WAV, OGG, or FLAC audio file');
  }

  const result = await uploadCloudinaryAsset(asset, {
    resourceType: 'video',
    folder: 'jangi/gallery/music',
    label: 'gallery soundtrack',
    onProgress,
    defaultExtension: 'mp3',
    defaultMimeType: 'audio/mpeg',
    browserError: 'The selected audio file could not be read by the browser',
  });
  if (result.resource_type !== 'video') {
    throw new Error('Cloudinary returned an unexpected resource type for the soundtrack');
  }
  return {
    audioUrl: result.secure_url,
    audioTitle: fileName.replace(/\.[^.]+$/, '').slice(0, 120),
  };
}
