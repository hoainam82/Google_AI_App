/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useRef, useEffect, useMemo } from 'react';
import { GoogleGenAI, Modality } from "@google/genai";
import mammoth from 'mammoth';
import { 
  FileText, 
  Upload, 
  Volume2, 
  Loader2, 
  Play, 
  Pause, 
  Download,
  CheckCircle2,
  AlertCircle,
  Image,
  Type,
  Send,
  Eye,
  X,
  ChevronDown,
  Music,
  Cloud,
  HardDrive,
  Link as LinkIcon,
  ExternalLink
} from 'lucide-react';
import { motion, AnimatePresence } from 'motion/react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';

// Utility for tailwind classes
function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

interface FileItem {
  id: string;
  file: File | null;
  name: string;
  text: string;
  audioUrl: string | null;
  imageUrl: string | null;
  status: 'idle' | 'processing' | 'converting' | 'completed' | 'error';
  imageStatus: 'idle' | 'generating' | 'completed' | 'error';
  driveAudioStatus: 'idle' | 'uploading' | 'completed' | 'error';
  driveImageStatus: 'idle' | 'uploading' | 'completed' | 'error';
  error: string | null;
}

export default function App() {
  const [files, setFiles] = useState<FileItem[]>([]);
  const [manualText, setManualText] = useState('');
  const [selectedVoice, setSelectedVoice] = useState('Kore');
  const [googleTokens, setGoogleTokens] = useState<any>(() => {
    const saved = localStorage.getItem('google_tokens');
    return saved ? JSON.parse(saved) : null;
  });
  const [currentPlayingId, setCurrentPlayingId] = useState<string | null>(null);
  const [isImportingDrive, setIsImportingDrive] = useState(false);
  const [permissionStatus, setPermissionStatus] = useState<'idle' | 'checking' | 'success' | 'error'>('idle');
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const voiceRef = useRef(selectedVoice);

  useEffect(() => {
    voiceRef.current = selectedVoice;
  }, [selectedVoice]);

  const SHARED_FOLDER_ID = useMemo(() => {
    const params = new URLSearchParams(window.location.search);
    const rawId = params.get('gdrive') || process.env.GDRIVE || '1E5rRog8zSeAJpNMFOpG7rAFbgQX_nSJ6';
    
    // Extract ID if it's a full URL
    const match = rawId.match(/[-\w]{25,}/);
    return match ? match[0] : rawId;
  }, []);

  const UPLOAD_FOLDER_ID = '1WzEXEHlsRsunOwB2IO1YmlGGrmLzC_sZ';

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (event.data?.type === 'GOOGLE_AUTH_SUCCESS') {
        const tokens = event.data.tokens;
        setGoogleTokens(tokens);
        localStorage.setItem('google_tokens', JSON.stringify(tokens));
      }
    };
    window.addEventListener('message', handleMessage);
    return () => window.removeEventListener('message', handleMessage);
  }, []);

  const voices = [
    { id: 'Kore', name: 'Kore (Cân bằng)', gender: 'Nữ' },
    { id: 'Charon', name: 'Charon (Trầm ấm)', gender: 'Nam' },
  ];

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const fileList = e.target.files;
    if (!fileList) return;

    const selectedFiles = Array.from(fileList);
    if (selectedFiles.length > 0) {
      const newFiles: FileItem[] = selectedFiles
        .filter((f: File) => f.name.endsWith('.docx'))
        .map((f: File) => ({
          id: Math.random().toString(36).substring(7),
          file: f,
          name: f.name,
          text: '',
          audioUrl: null,
          imageUrl: null,
          status: 'processing',
          imageStatus: 'idle',
          driveAudioStatus: 'idle',
          driveImageStatus: 'idle',
          error: null
        }));

      setFiles(prev => [...prev, ...newFiles]);
      
      // Process each new file
      for (const item of newFiles) {
        processFile(item.id, item.file);
      }
    }
    // Reset input
    e.target.value = '';
  };

  const processFile = async (id: string, file: File) => {
    try {
      const arrayBuffer = await file.arrayBuffer();
      const result = await mammoth.extractRawText({ arrayBuffer });
      const extractedText = result.value.trim();
      
      if (!extractedText) {
        throw new Error('Không tìm thấy nội dung văn bản.');
      }
      
      setFiles(prev => prev.map(item => 
        item.id === id ? { ...item, text: extractedText, status: 'idle' } : item
      ));

      // Tự động chuyển đổi sang audio và ảnh
      convertToAudio(id, extractedText);
      generateImage(id, extractedText);
    } catch (err) {
      console.error('Error processing file:', err);
      setFiles(prev => prev.map(item => 
        item.id === id ? { ...item, status: 'error', error: 'Lỗi đọc tệp' } : item
      ));
    }
  };

  const pcmToWavBlob = (pcmData: Uint8Array) => {
    const sampleRate = 24000;
    const numChannels = 1;
    const bitsPerSample = 16;
    const header = new ArrayBuffer(44);
    const view = new DataView(header);

    const writeString = (v: DataView, offset: number, string: string) => {
      for (let i = 0; i < string.length; i++) {
        v.setUint8(offset + i, string.charCodeAt(i));
      }
    };

    writeString(view, 0, 'RIFF');
    view.setUint32(4, 36 + pcmData.length, true);
    writeString(view, 8, 'WAVE');
    writeString(view, 12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, numChannels, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * numChannels * (bitsPerSample / 8), true);
    view.setUint16(32, numChannels * (bitsPerSample / 8), true);
    view.setUint16(34, bitsPerSample, true);
    writeString(view, 36, 'data');
    view.setUint32(40, pcmData.length, true);

    return new Blob([header, pcmData], { type: 'audio/wav' });
  };

  const generateImage = async (id: string, text: string) => {
    setFiles(prev => prev.map(f => f.id === id ? { ...f, imageStatus: 'generating' } : f));

    try {
      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || '' });
      
      // Step 1: Generate a detailed prompt for the image in Vietnamese as requested
      const promptResponse = await ai.models.generateContent({
        model: "gemini-3-flash-preview",
        contents: `Hãy giúp tôi tạo câu prompt tạo hình ảnh từ nội dung này, mục đích để tôi post facebook minh họa cho nội dung. Hình ảnh tươi sáng, liên quan đến sức khỏe, và liên quan đến nội dung, bằng tiếng việt. Nội dung: ${text.slice(0, 2000)}`,
      });

      const imagePrompt = promptResponse.text || "Hình ảnh tươi sáng về sức khỏe";

      // Step 2: Use the generated prompt to create the image
      const imageResponse = await ai.models.generateContent({
        model: 'gemini-2.5-flash-image',
        contents: [{ text: imagePrompt }],
        config: {
          imageConfig: {
            aspectRatio: "1:1",
          },
        },
      });

      let base64Image = '';
      for (const part of imageResponse.candidates?.[0]?.content?.parts || []) {
        if (part.inlineData) {
          base64Image = part.inlineData.data;
          break;
        }
      }

      if (base64Image) {
        const imageUrl = `data:image/png;base64,${base64Image}`;
        setFiles(prev => prev.map(f => f.id === id ? { ...f, imageUrl, imageStatus: 'completed' } : f));
        
        if (googleTokens) {
          uploadToDrive(id, 'image');
        }
      } else {
        throw new Error('Không nhận được dữ liệu hình ảnh.');
      }
    } catch (err) {
      console.error('Error generating image:', err);
      setFiles(prev => prev.map(f => f.id === id ? { ...f, imageStatus: 'error' } : f));
    }
  };

  const handleManualSubmit = () => {
    if (!manualText.trim()) return;

    const id = Math.random().toString(36).substring(7);
    const newItem: FileItem = {
      id,
      file: null,
      name: `Văn bản nhập tay - ${new Date().toLocaleTimeString()}`,
      text: manualText,
      audioUrl: null,
      imageUrl: null,
      status: 'converting',
      imageStatus: 'idle',
      driveAudioStatus: 'idle',
      driveImageStatus: 'idle',
      error: null
    };

    setFiles(prev => [newItem, ...prev]);
    convertToAudio(id, manualText);
    generateImage(id, manualText);
    setManualText('');
  };

  const connectGoogleDrive = async () => {
    try {
      const response = await fetch('/api/auth/google/url');
      const { url } = await response.json();
      window.open(url, 'google_auth', 'width=600,height=700');
    } catch (err) {
      console.error('Failed to get Google auth URL:', err);
      alert('Lỗi khi kết nối với Google Drive');
    }
  };

  const uploadToDrive = async (id: string, type: 'audio' | 'image') => {
    const item = files.find(f => f.id === id);
    if (!item) return;
    if (type === 'audio' && !item.audioUrl) return;
    if (type === 'image' && !item.imageUrl) return;

    if (!googleTokens) {
      connectGoogleDrive();
      return;
    }

    setFiles(prev => prev.map(f => f.id === id ? { 
      ...f, 
      [type === 'audio' ? 'driveAudioStatus' : 'driveImageStatus']: 'uploading' 
    } : f));

    try {
      const url = type === 'audio' ? item.audioUrl! : item.imageUrl!;
      const blob = await fetch(url).then(r => r.blob());
      const formData = new FormData();
      formData.append('file', blob);
      formData.append('tokens', JSON.stringify(googleTokens));
      formData.append('folderId', UPLOAD_FOLDER_ID);
      formData.append('fileName', `${item.name.replace('.docx', '')}_${type === 'audio' ? 'audio.wav' : 'image.png'}`);

      const response = await fetch('/api/drive/upload', {
        method: 'POST',
        body: formData,
      });

      if (!response.ok) throw new Error('Upload failed');

      setFiles(prev => prev.map(f => f.id === id ? { 
        ...f, 
        [type === 'audio' ? 'driveAudioStatus' : 'driveImageStatus']: 'completed' 
      } : f));
    } catch (err) {
      console.error('Google Drive upload error:', err);
      setFiles(prev => prev.map(f => f.id === id ? { 
        ...f, 
        [type === 'audio' ? 'driveAudioStatus' : 'driveImageStatus']: 'error' 
      } : f));
    }
  };

  const checkWritePermission = async () => {
    if (!googleTokens) {
      connectGoogleDrive();
      return;
    }

    setPermissionStatus('checking');
    try {
      const response = await fetch('/api/drive/check-permission', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tokens: JSON.stringify(googleTokens),
          folderId: UPLOAD_FOLDER_ID
        }),
      });

      const data = await response.json();
      if (data.status === 'ok') {
        setPermissionStatus('success');
        setTimeout(() => setPermissionStatus('idle'), 3000);
      } else {
        throw new Error(data.error || 'Lỗi kiểm tra quyền');
      }
    } catch (err) {
      console.error('Permission check error:', err);
      setPermissionStatus('error');
      alert('Lỗi: ' + (err instanceof Error ? err.message : 'Không có quyền ghi vào thư mục này.'));
    }
  };

  const convertToAudio = async (id: string, providedText?: string) => {
    setFiles(prev => prev.map(f => f.id === id ? { ...f, status: 'converting' } : f));

    try {
      let textToConvert = providedText;
      if (!textToConvert) {
        setFiles(prev => {
          textToConvert = prev.find(f => f.id === id)?.text;
          return prev;
        });
      }
      
      if (!textToConvert) {
        throw new Error('Không có văn bản để chuyển đổi');
      }

      const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY || '' });
      const voiceToUse = voiceRef.current;
      
      // Split text into chunks to support very long content
      // 4000 characters is a safe chunk size for high quality TTS
      const chunkSize = 4000;
      const chunks: string[] = [];
      for (let i = 0; i < textToConvert.length; i += chunkSize) {
        chunks.push(textToConvert.slice(i, i + chunkSize));
      }

      // Process chunks with concurrency control and retries
      const allPcmData: Uint8Array[] = [];
      const concurrency = 2;
      const maxRetries = 3;

      for (let i = 0; i < chunks.length; i += concurrency) {
        const batch = chunks.slice(i, i + concurrency);
        const batchResults = await Promise.all(batch.map(async (chunkText) => {
          for (let attempt = 1; attempt <= maxRetries; attempt++) {
            try {
              const response = await ai.models.generateContent({
                model: "gemini-2.5-flash-preview-tts",
                contents: [{ 
                  parts: [{ 
                    text: `Hãy đọc đoạn văn bản sau bằng tiếng Việt với giọng đọc truyền cảm: ${chunkText}` 
                  }] 
                }],
                config: {
                  responseModalities: [Modality.AUDIO],
                  speechConfig: {
                    voiceConfig: {
                      prebuiltVoiceConfig: { voiceName: voiceToUse },
                    },
                  },
                },
              });

              const base64Audio = response.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data;
              if (base64Audio) {
                const byteCharacters = atob(base64Audio);
                const pcmData = new Uint8Array(byteCharacters.length);
                for (let j = 0; j < byteCharacters.length; j++) {
                  pcmData[j] = byteCharacters.charCodeAt(j);
                }
                return pcmData;
              }
              throw new Error('No audio data in response');
            } catch (err) {
              console.error(`Attempt ${attempt} failed for chunk:`, err);
              if (attempt === maxRetries) return null;
              await new Promise(resolve => setTimeout(resolve, 1000 * attempt)); // Exponential backoff
            }
          }
          return null;
        }));
        allPcmData.push(...batchResults.filter((data): data is Uint8Array => data !== null));
      }

      if (allPcmData.length > 0) {
        // Merge all PCM chunks
        const totalLength = allPcmData.reduce((acc, curr) => acc + curr.length, 0);
        const mergedPcm = new Uint8Array(totalLength);
        let offset = 0;
        for (const chunk of allPcmData) {
          mergedPcm.set(chunk, offset);
          offset += chunk.length;
        }

        const audioBlob = pcmToWavBlob(mergedPcm);
        const url = URL.createObjectURL(audioBlob);
        setFiles(prev => prev.map(f => f.id === id ? { ...f, audioUrl: url, status: 'completed' } : f));

        if (googleTokens) {
          uploadToDrive(id, 'audio');
        }
      } else {
        throw new Error('Không nhận được dữ liệu âm thanh.');
      }
    } catch (err) {
      console.error('Error generating audio:', err);
      setFiles(prev => prev.map(f => f.id === id ? { ...f, status: 'error', error: 'Lỗi chuyển đổi' } : f));
    }
  };

  const togglePlay = (id: string) => {
    const item = files.find(f => f.id === id);
    if (!item || !item.audioUrl) return;

    if (currentPlayingId === id) {
      if (audioRef.current?.paused) {
        audioRef.current.play();
      } else {
        audioRef.current?.pause();
      }
    } else {
      if (audioRef.current) {
        audioRef.current.src = item.audioUrl;
        audioRef.current.play();
      }
      setCurrentPlayingId(id);
    }
  };

  const playNext = () => {
    setFiles(currentFiles => {
      const currentIndex = currentFiles.findIndex(f => f.id === currentPlayingId);
      if (currentIndex === -1) return currentFiles;
      
      const nextFile = currentFiles.slice(currentIndex + 1).find(f => f.status === 'completed');
      if (nextFile) {
        // We need to trigger playback. Since we are in a setFiles, we should probably use a side effect or handle it outside.
        // But togglePlay needs the latest state.
        setTimeout(() => togglePlay(nextFile.id), 0);
      } else {
        setCurrentPlayingId(null);
      }
      return currentFiles;
    });
  };

  const removeFile = (id: string) => {
    setFiles(prev => {
      const item = prev.find(f => f.id === id);
      if (item?.audioUrl) URL.revokeObjectURL(item.audioUrl);
      if (item?.imageUrl && item.imageUrl.startsWith('blob:')) URL.revokeObjectURL(item.imageUrl);
      return prev.filter(f => f.id !== id);
    });
    if (currentPlayingId === id) {
      audioRef.current?.pause();
      setCurrentPlayingId(null);
    }
  };

  const importFromDrive = async () => {
    const apiKey = process.env.GOOGLE_API_KEY;
    console.log('Importing from Drive. Folder ID:', SHARED_FOLDER_ID);
    console.log('API Key present:', !!apiKey);

    if (!apiKey) {
      alert('Vui lòng cấu hình GOOGLE_API_KEY trong môi trường.');
      return;
    }

    setIsImportingDrive(true);
    try {
      // List files in folder
      const listUrl = `https://www.googleapis.com/drive/v3/files?q='${SHARED_FOLDER_ID}'+in+parents+and+mimeType='application/vnd.openxmlformats-officedocument.wordprocessingml.document'+and+trashed=false&fields=files(id,name,size)&key=${apiKey}`;
      console.log('Fetching file list from:', listUrl.replace(apiKey, 'REDACTED'));
      
      const response = await fetch(listUrl);
      const data = await response.json();

      if (data.error) {
        console.error('Drive API Error:', data.error);
        throw new Error(data.error.message);
      }

      const driveFiles = data.files || [];
      console.log(`Found ${driveFiles.length} .docx files in folder.`);
      if (driveFiles.length === 0) {
        alert('Không tìm thấy tệp .docx nào trong thư mục này.');
        return;
      }

      // Filter out files that are already in the list
      const existingNames = new Set(files.map(f => f.file.name));
      const newDriveFiles = driveFiles.filter(df => !existingNames.has(df.name));

      if (newDriveFiles.length === 0) {
        alert('Tất cả tệp trong thư mục đã có trong danh sách.');
        return;
      }

      const newItems: FileItem[] = [];

      for (const driveFile of newDriveFiles) {
        // Download file content
        const downloadUrl = `https://www.googleapis.com/drive/v3/files/${driveFile.id}?alt=media&key=${apiKey}`;
        const fileResponse = await fetch(downloadUrl);
        const blob = await fileResponse.blob();
        const file = new File([blob], driveFile.name, { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' });

        const newItem: FileItem = {
          id: Math.random().toString(36).substring(7),
          file: file,
          name: driveFile.name,
          text: '',
          audioUrl: null,
          imageUrl: null,
          status: 'processing',
          imageStatus: 'idle',
          driveAudioStatus: 'idle',
          driveImageStatus: 'idle',
          error: null
        };
        newItems.push(newItem);
      }

      setFiles(prev => [...prev, ...newItems]);
      
      // Process each new file
      for (const item of newItems) {
        processFile(item.id, item.file);
      }
    } catch (err) {
      console.error('Error importing from Drive:', err);
      alert('Lỗi khi nhập từ Google Drive: ' + (err instanceof Error ? err.message : 'Vui lòng kiểm tra quyền truy cập thư mục.'));
    } finally {
      setIsImportingDrive(false);
    }
  };

  return (
    <div className="min-h-screen bg-[#f8f9fa] text-[#1a1a1a] font-sans p-4 md:p-8">
      <div className="max-w-4xl mx-auto">
        {/* Header */}
        <header className="mb-10 flex flex-col md:flex-row md:items-end justify-between gap-6">
          <div className="text-left">
            <div className="flex items-center space-x-3 mb-4">
              <div className="w-12 h-12 bg-emerald-600 rounded-2xl flex items-center justify-center shadow-lg shadow-emerald-200">
                <Music className="w-6 h-6 text-white" />
              </div>
              <h1 className="text-3xl font-semibold tracking-tight">Word Playlist</h1>
            </div>
            <p className="text-[#6c757d] text-lg">Chuyển đổi nhiều tệp Word sang Audio cùng lúc</p>
          </div>

          {/* Voice Selection & Drive Connection */}
          <div className="flex flex-col md:flex-row gap-4 items-end">
            <div className="relative group flex-1 md:flex-none">
              <label className="block text-xs font-semibold text-[#6c757d] uppercase tracking-wider mb-2 ml-1">
                Giọng đọc AI
              </label>
              <div className="relative">
                <select 
                  value={selectedVoice}
                  onChange={(e) => setSelectedVoice(e.target.value)}
                  className="appearance-none w-full md:w-64 bg-white border border-black/5 rounded-xl px-4 py-3 pr-10 text-sm font-medium focus:outline-none focus:ring-2 focus:ring-emerald-500/20 shadow-sm cursor-pointer transition-all hover:border-black/10"
                >
                  {voices.map(v => (
                    <option key={v.id} value={v.id}>{v.name} ({v.gender})</option>
                  ))}
                </select>
                <ChevronDown className="absolute right-3 top-1/2 -translate-y-1/2 w-4 h-4 text-[#6c757d] pointer-events-none" />
              </div>
            </div>

            <button
              onClick={googleTokens ? () => {
                localStorage.removeItem('google_tokens');
                setGoogleTokens(null);
              } : connectGoogleDrive}
              className={cn(
                "flex items-center gap-2 px-6 py-3 rounded-xl text-sm font-semibold transition-all shadow-sm h-[46px]",
                googleTokens 
                  ? "bg-emerald-50 text-emerald-700 border border-emerald-100 hover:bg-emerald-100" 
                  : "bg-blue-600 text-white hover:bg-blue-700"
              )}
            >
              <HardDrive className="w-4 h-4" />
              {googleTokens ? 'Đã kết nối Drive' : 'Kết nối Google Drive'}
            </button>

            {googleTokens && (
              <button
                onClick={checkWritePermission}
                disabled={permissionStatus === 'checking'}
                className={cn(
                  "flex items-center gap-2 px-4 py-3 rounded-xl text-xs font-semibold transition-all shadow-sm h-[46px] border",
                  permissionStatus === 'success' ? "bg-emerald-500 text-white border-emerald-500" :
                  permissionStatus === 'error' ? "bg-red-50 text-red-600 border-red-100" :
                  "bg-white text-[#1a1a1a] border-black/5 hover:bg-gray-50"
                )}
              >
                {permissionStatus === 'checking' ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : permissionStatus === 'success' ? (
                  <CheckCircle2 className="w-4 h-4" />
                ) : (
                  <AlertCircle className="w-4 h-4" />
                )}
                {permissionStatus === 'checking' ? 'Đang kiểm tra...' : 
                 permissionStatus === 'success' ? 'Quyền ghi OK' : 
                 'Kiểm tra quyền ghi'}
              </button>
            )}
          </div>
        </header>

        <main className="space-y-8">
          {/* Input Options */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            {/* Manual Text Input Area */}
            <motion.div
              initial={{ opacity: 0, y: 10 }}
              animate={{ opacity: 1, y: 0 }}
              className="bg-white rounded-[28px] p-6 shadow-sm border border-black/5 md:col-span-2"
            >
              <div className="flex items-center space-x-3 mb-4">
                <div className="w-10 h-10 bg-emerald-50 rounded-xl flex items-center justify-center">
                  <Type className="w-5 h-5 text-emerald-600" />
                </div>
                <h3 className="text-base font-semibold">Nhập văn bản trực tiếp</h3>
              </div>
              
              <div className="relative">
                <textarea
                  value={manualText}
                  onChange={(e) => setManualText(e.target.value)}
                  placeholder="Dán hoặc nhập nội dung văn bản tại đây..."
                  className="w-full h-32 bg-[#f8f9fa] border border-black/5 rounded-2xl p-4 text-sm focus:outline-none focus:ring-2 focus:ring-emerald-500/20 resize-none transition-all"
                />
                <button
                  onClick={handleManualSubmit}
                  disabled={!manualText.trim()}
                  className="absolute bottom-4 right-4 bg-emerald-600 text-white p-2 rounded-xl hover:bg-emerald-700 transition-all shadow-md disabled:opacity-50 disabled:cursor-not-allowed"
                  title="Gửi nội dung"
                >
                  <Send className="w-4 h-4" />
                </button>
              </div>
            </motion.div>

            {/* Upload Area */}
            <motion.div
              initial={{ opacity: 0, x: -10 }}
              animate={{ opacity: 1, x: 0 }}
              className="bg-white rounded-[28px] p-8 shadow-sm border border-black/5 text-center relative overflow-hidden group cursor-pointer border-dashed border-2 hover:border-emerald-500/50 transition-colors"
              onClick={() => document.getElementById('fileInput')?.click()}
            >
              <input 
                id="fileInput"
                type="file" 
                accept=".docx" 
                multiple
                className="hidden" 
                onChange={handleFileChange}
              />
              <div className="relative z-10">
                <div className="w-12 h-12 bg-emerald-50 rounded-full flex items-center justify-center mx-auto mb-4 group-hover:scale-110 transition-transform duration-300">
                  <Upload className="w-5 h-5 text-emerald-600" />
                </div>
                <h3 className="text-base font-semibold mb-1">Tải lên từ máy</h3>
                <p className="text-[#6c757d] text-xs">Chọn tệp .docx</p>
              </div>
            </motion.div>

            {/* Google Drive Area */}
            <motion.div
              initial={{ opacity: 0, x: 10 }}
              animate={{ opacity: 1, x: 0 }}
              className="bg-white rounded-[28px] p-8 shadow-sm border border-black/5 flex flex-col justify-center"
            >
              <div className="flex items-center space-x-3 mb-4">
                <div className="w-10 h-10 bg-blue-50 rounded-xl flex items-center justify-center">
                  <LinkIcon className="w-5 h-5 text-blue-600" />
                </div>
                <h3 className="text-base font-semibold">Thư mục tài liệu</h3>
              </div>
              
              <button 
                onClick={importFromDrive}
                disabled={isImportingDrive}
                className="w-full bg-blue-600 text-white px-6 py-3 rounded-xl text-sm font-semibold hover:bg-blue-700 transition-all shadow-md hover:shadow-lg disabled:opacity-50 disabled:cursor-not-allowed flex items-center justify-center gap-3"
              >
                {isImportingDrive ? (
                  <>
                    <Loader2 className="w-5 h-5 animate-spin" />
                    <span>Đang đồng bộ...</span>
                  </>
                ) : (
                  <>
                    <ExternalLink className="w-5 h-5" />
                    <span>Đồng bộ từ Google Drive</span>
                  </>
                )}
              </button>
              
              <p className="text-[10px] text-[#6c757d] mt-4 text-center">
                Tự động lấy tất cả tệp Word từ thư mục được chỉ định
              </p>
            </motion.div>
          </div>

          {/* Playlist Section */}
          <div className="space-y-4">
            <div className="flex items-center justify-between px-2">
              <h2 className="text-sm font-bold text-[#6c757d] uppercase tracking-widest">Danh sách phát ({files.length})</h2>
              {files.length > 0 && (
                <button 
                  onClick={() => setFiles([])}
                  className="text-xs font-semibold text-red-500 hover:text-red-600 transition-colors"
                >
                  Xóa tất cả
                </button>
              )}
            </div>

            <div className="space-y-3">
              <AnimatePresence mode="popLayout">
                {files.map((item) => (
                  <motion.div
                    key={item.id}
                    layout
                    initial={{ opacity: 0, x: -20 }}
                    animate={{ opacity: 1, x: 0 }}
                    exit={{ opacity: 0, scale: 0.95 }}
                    className={cn(
                      "bg-white rounded-2xl p-4 shadow-sm border transition-all flex items-center gap-4 group",
                      currentPlayingId === item.id ? "border-emerald-500/30 bg-emerald-50/30" : "border-black/5"
                    )}
                  >
                    {/* Status Icon / Play Button */}
                    <div className="flex-shrink-0">
                      {item.status === 'processing' || item.status === 'converting' ? (
                        <div className="w-12 h-12 rounded-xl bg-gray-50 flex items-center justify-center">
                          <Loader2 className="w-5 h-5 animate-spin text-emerald-600" />
                        </div>
                      ) : item.status === 'completed' ? (
                        <button 
                          onClick={() => togglePlay(item.id)}
                          className={cn(
                            "w-12 h-12 rounded-xl flex items-center justify-center transition-all shadow-sm",
                            currentPlayingId === item.id 
                              ? "bg-emerald-600 text-white" 
                              : "bg-white border border-black/5 text-[#1a1a1a] hover:bg-gray-50"
                          )}
                        >
                          {currentPlayingId === item.id && !audioRef.current?.paused ? (
                            <Pause className="w-5 h-5 fill-current" />
                          ) : (
                            <Play className="w-5 h-5 fill-current ml-0.5" />
                          )}
                        </button>
                      ) : (
                        <div className="w-12 h-12 rounded-xl bg-gray-50 flex items-center justify-center">
                          <FileText className="w-5 h-5 text-[#6c757d]" />
                        </div>
                      )}
                    </div>

                    {/* File Info */}
                    <div className="flex-grow min-w-0">
                      <div className="flex items-center gap-2">
                        <h4 className="font-semibold text-sm truncate">{item.name}</h4>
                        <div className="flex items-center gap-1">
                          {item.audioUrl && (
                            <div className="flex items-center gap-1">
                              <a 
                                href={item.audioUrl} 
                                download={`${item.name.replace('.docx', '')}.wav`}
                                className="p-1 text-emerald-600 hover:text-emerald-700 transition-colors flex-shrink-0"
                                title="Tải xuống audio"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </a>
                              <button
                                onClick={() => uploadToDrive(item.id, 'audio')}
                                disabled={item.driveAudioStatus === 'uploading'}
                                className={cn(
                                  "p-1 transition-colors flex-shrink-0",
                                  item.driveAudioStatus === 'completed' ? "text-blue-500" : 
                                  item.driveAudioStatus === 'uploading' ? "text-gray-400 animate-pulse" :
                                  "text-blue-400 hover:text-blue-500"
                                )}
                                title="Tải lên Google Drive"
                              >
                                {item.driveAudioStatus === 'uploading' ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <HardDrive className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          )}
                          {item.imageUrl && (
                            <div className="flex items-center gap-1">
                              <a 
                                href={item.imageUrl} 
                                target="_blank"
                                rel="noreferrer"
                                className="p-1 text-blue-600 hover:text-blue-700 transition-colors flex-shrink-0"
                                title="Xem ảnh minh họa"
                              >
                                <Eye className="w-3.5 h-3.5" />
                              </a>
                              <a 
                                href={item.imageUrl} 
                                download={`${item.name.replace('.docx', '')}.png`}
                                className="p-1 text-blue-600 hover:text-blue-700 transition-colors flex-shrink-0"
                                title="Tải ảnh minh họa"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </a>
                              <button
                                onClick={() => uploadToDrive(item.id, 'image')}
                                disabled={item.driveImageStatus === 'uploading'}
                                className={cn(
                                  "p-1 transition-colors flex-shrink-0",
                                  item.driveImageStatus === 'completed' ? "text-blue-500" : 
                                  item.driveImageStatus === 'uploading' ? "text-gray-400 animate-pulse" :
                                  "text-blue-400 hover:text-blue-500"
                                )}
                                title="Tải lên Google Drive"
                              >
                                {item.driveImageStatus === 'uploading' ? (
                                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                                ) : (
                                  <HardDrive className="w-3.5 h-3.5" />
                                )}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                      
                      {item.imageUrl && (
                        <div className="mt-2 mb-1">
                          <img 
                            src={item.imageUrl} 
                            alt="Minh họa" 
                            className="w-20 h-20 object-cover rounded-lg border border-black/5 shadow-sm"
                            referrerPolicy="no-referrer"
                          />
                        </div>
                      )}
                      <div className="flex items-center gap-2 mt-1">
                        {item.file && (
                          <span className="text-[10px] text-[#6c757d] font-medium uppercase tracking-wider">
                            {(item.file.size / 1024).toFixed(0)} KB
                          </span>
                        )}
                        {item.file && <span className="text-[10px] text-[#dee2e6]">•</span>}
                        <span className={cn(
                          "text-[10px] font-bold uppercase tracking-wider",
                          item.status === 'completed' ? "text-emerald-600" :
                          item.status === 'error' ? "text-red-500" :
                          "text-[#6c757d]"
                        )}>
                          {item.status === 'idle' ? 'Sẵn sàng' :
                           item.status === 'processing' ? 'Đang đọc...' :
                           item.status === 'converting' ? 'Đang chuyển đổi...' :
                           item.status === 'completed' ? 'Audio xong' : 'Lỗi audio'}
                        </span>
                        <span className="text-[10px] text-[#dee2e6]">•</span>
                        <span className={cn(
                          "text-[10px] font-bold uppercase tracking-wider",
                          item.imageStatus === 'completed' ? "text-blue-600" :
                          item.imageStatus === 'error' ? "text-red-500" :
                          "text-[#6c757d]"
                        )}>
                          {item.imageStatus === 'idle' ? 'Chờ tạo ảnh' :
                           item.imageStatus === 'generating' ? 'Đang tạo ảnh...' :
                           item.imageStatus === 'completed' ? 'Ảnh xong' : 'Lỗi ảnh'}
                        </span>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                      <button 
                        onClick={() => removeFile(item.id)}
                        className="p-2 text-[#6c757d] hover:text-red-500 transition-colors"
                        title="Xóa"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </motion.div>
                ))}
              </AnimatePresence>

              {files.length === 0 && (
                <div className="py-20 text-center bg-white rounded-3xl border border-black/5 border-dashed">
                  <Music className="w-12 h-12 text-[#dee2e6] mx-auto mb-4" />
                  <p className="text-[#6c757d] font-medium">Chưa có tệp nào trong danh sách</p>
                </div>
              )}
            </div>
          </div>
        </main>

        {/* Hidden Audio Element */}
        <audio 
          ref={audioRef} 
          onPlay={() => setCurrentPlayingId(currentPlayingId)}
          onPause={() => setCurrentPlayingId(currentPlayingId)}
          onEnded={playNext}
          className="hidden"
        />

        {/* Footer */}
        <footer className="mt-16 text-center">
          <div className="inline-flex items-center gap-2 px-4 py-2 bg-white rounded-full border border-black/5 shadow-sm">
            <div className="w-2 h-2 bg-emerald-500 rounded-full animate-pulse" />
            <span className="text-[10px] font-bold text-[#6c757d] uppercase tracking-widest">Powered by Gemini AI</span>
          </div>
        </footer>
      </div>
    </div>
  );
}
