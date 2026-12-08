/**
 * Centralized API client helper for RetailMaster POS
 */

const BASE_URL = '/api';

/**
 * Downloads a file (e.g. Excel ledger) with auth headers and triggers browser save.
 */
export async function downloadFile(endpoint, fallbackName = 'download.xlsx') {
  const token = localStorage.getItem('pos_token');
  const headers = {};
  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(`${BASE_URL}${endpoint}`, { headers });

  if (!response.ok) {
    let message = `Download failed with status ${response.status}`;
    try {
      const data = await response.json();
      message = data.error || data.message || message;
    } catch (e) {
      // non-JSON error body
    }
    throw new Error(message);
  }

  const blob = await response.blob();
  const contentDisposition = response.headers.get('content-disposition') || '';
  const match = contentDisposition.match(/filename="?([^";]+)"?/i);
  const filename = (match && match[1]) ? match[1] : fallbackName;

  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);

  return filename;
}

export async function apiRequest(endpoint, options = {}) {
  const token = localStorage.getItem('pos_token');
  const headers = {
    ...options.headers,
  };

  // If payload is not FormData, set Content-Type to application/json
  if (!(options.body instanceof FormData)) {
    headers['Content-Type'] = 'application/json';
  }

  if (token) {
    headers['Authorization'] = `Bearer ${token}`;
  }

  const config = {
    ...options,
    headers,
  };

  try {
    const response = await fetch(`${BASE_URL}${endpoint}`, config);
    
    // Handle binary file downloads
    const contentType = response.headers.get('content-type');
    if (contentType && (contentType.includes('spreadsheetml') || contentType.includes('octet-stream'))) {
      if (!response.ok) throw new Error('File download failed');
      return response.blob();
    }

    const data = await response.json().catch(() => ({}));

    if (!response.ok) {
      const errorMsg = data.error || data.message || `Request failed with status ${response.status}`;
      throw new Error(errorMsg);
    }

    return data;
  } catch (error) {
    console.error(`API Error on ${endpoint}:`, error.message);
    throw error;
  }
}
