import { useState, useEffect, useRef, useCallback } from 'react';
import { uploadMediaDirect } from '../utils/uploadMedia';
import { openCamera, startRecording as startMediaRecording } from '../utils/recordMedia';
import { COMPOSE_TYPES } from '../utils/composeTypes';
import AudioPlayer from './AudioPlayer';

/**
 * One composer for every place that writes into a thread (v22): the coach's
 * first answer, thread replies on both sides, and new messages without a
 * check-in. Before v22 there were four copies of this form, each with its own
 * recorder wiring.
 *
 * It opens directly in `initialType` — video with the camera preview running,
 * voice with the record button — so the three buttons in front of it
 * (ComposeButtons) are one tap away from recording. `onSend({ type, text,
 * mediaPath })` does the actual write; media is uploaded here first.
 */
export default function MessageComposer({
  initialType,
  title,
  icon = '/icons/coach-response.png',
  placeholder = 'Your message...',
  videoBitsPerSecond = 1000000,
  failText = 'Failed to send.',
  tone = 'gold',
  onSend,
  onSubmitted,
  onCancel,
}) {
  const [responseType, setResponseType] = useState(initialType || 'text');
  const [recording, setRecording] = useState(false);
  const [mediaBlob, setMediaBlob] = useState(null);
  const [mediaBlobUrl, setMediaBlobUrl] = useState(null);
  const [textNote, setTextNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const mediaRecorderRef = useRef(null);
  const streamRef = useRef(null);
  const videoPreviewRef = useRef(null);

  // Stable blob URL — prevents video flicker during upload progress updates
  useEffect(() => {
    if (mediaBlob) {
      const url = URL.createObjectURL(mediaBlob);
      setMediaBlobUrl(url);
      return () => URL.revokeObjectURL(url);
    }
    setMediaBlobUrl(null);
  }, [mediaBlob]);

  // Camera preview while in video mode and not recording. The preview stream is
  // switched off again when the mode changes or the composer closes — before
  // v22 the camera light stayed on after Cancel. Once recording starts, the
  // recorder owns the stream (streamRef is cleared) and releases it itself.
  useEffect(() => {
    if (responseType !== 'video' || mediaBlob || recording) return undefined;
    let cancelled = false;
    let stream = null;
    openCamera()
      .then(s => {
        stream = s;
        if (cancelled) { s.getTracks().forEach(t => t.stop()); return; }
        streamRef.current = s;
        if (videoPreviewRef.current) {
          videoPreviewRef.current.srcObject = s;
          videoPreviewRef.current.play().catch(() => {});
        }
      })
      .catch(() => {});
    return () => {
      cancelled = true;
      if (stream && streamRef.current === stream) {
        stream.getTracks().forEach(t => t.stop());
        streamRef.current = null;
      }
    };
  }, [responseType, mediaBlob, recording]);

  // Closing the composer mid-recording stops the recorder (and with it every track).
  useEffect(() => () => {
    const r = mediaRecorderRef.current;
    if (r && r.state === 'recording') r.stop();
  }, []);

  const startRecording = useCallback(async () => {
    try {
      // Shared recorder (utils/recordMedia): records what the preview shows, upright.
      mediaRecorderRef.current = await startMediaRecording({
        type: responseType,
        previewEl: videoPreviewRef.current,
        previewStream: streamRef.current,
        videoBitsPerSecond,
        onStop: setMediaBlob,
      });
      streamRef.current = null;
      setRecording(true);
    } catch {
      alert('Could not access camera/microphone. Please allow permissions.');
    }
  }, [responseType, videoBitsPerSecond]);

  const stopRecording = () => {
    if (mediaRecorderRef.current && recording) {
      mediaRecorderRef.current.stop();
      setRecording(false);
    }
  };

  const switchType = (type) => {
    if (type === responseType || recording || submitting) return;
    setMediaBlob(null);
    setResponseType(type);
  };

  const handleSubmit = async () => {
    if (responseType === 'text' && !textNote.trim()) return;
    if ((responseType === 'video' || responseType === 'audio') && !mediaBlob) return;
    setSubmitting(true);
    setUploadProgress(0);
    try {
      let mediaPath = null;
      if (mediaBlob) {
        const ext = mediaBlob.type?.includes('mp4') ? 'mp4' : 'webm';
        mediaPath = await uploadMediaDirect(mediaBlob, ext, setUploadProgress);
      }
      await onSend({ type: responseType, text: textNote || '', mediaPath });
      onSubmitted?.();
    } catch {
      alert(failText);
    } finally {
      setSubmitting(false);
      setUploadProgress(0);
    }
  };

  const frame = tone === 'gold' ? 'border-gold-500/20' : 'border-forest-600/30';

  return (
    <div className={`mt-3 bg-forest-700/50 rounded-xl p-4 border ${frame} animate-fade-in`}
         data-composer={responseType} onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-2 mb-3">
        {icon && <img src={icon} alt="" className="w-7 h-7" />}
        {title && <h4 className="text-warm-white text-sm font-medium">{title}</h4>}
        <div className="ml-auto flex gap-1">
          {COMPOSE_TYPES.map(opt => (
            <button key={opt.type} type="button" onClick={() => switchType(opt.type)}
              disabled={recording || submitting}
              className={`px-2 py-1 rounded-lg text-xs transition-colors ${
                responseType === opt.type ? 'bg-gold-500/25 text-gold-400' : 'text-earth-500 hover:text-earth-300'
              }`}>
              {opt.label.split(' ')[0]}
            </button>
          ))}
        </div>
      </div>

      {responseType === 'text' ? (
        <div className="space-y-3">
          <textarea
            value={textNote}
            onChange={(e) => setTextNote(e.target.value)}
            placeholder={placeholder}
            className="w-full h-28 bg-forest-800 border border-forest-600/50 rounded-xl p-3 text-warm-white placeholder-earth-700 focus:outline-none focus:border-gold-500/50 resize-none text-sm"
            autoFocus
          />
          <button onClick={handleSubmit} disabled={submitting || !textNote.trim()}
            className="w-full py-2.5 bg-gold-500 text-forest-900 font-medium rounded-lg text-sm hover:bg-gold-400 transition-colors disabled:opacity-50">
            {submitting ? 'Sending...' : 'Send'}
          </button>
        </div>
      ) : (
        <div className="space-y-3">
          {responseType === 'video' && (
            <div className="relative rounded-xl overflow-hidden bg-black aspect-[3/4]">
              <video ref={videoPreviewRef} className="w-full h-full object-contain" style={{ transform: 'scaleX(-1)' }} muted playsInline />
              {mediaBlob && !recording && mediaBlobUrl && (
                <video src={mediaBlobUrl} className="absolute inset-0 w-full h-full object-contain" controls playsInline />
              )}
            </div>
          )}

          {responseType === 'audio' && mediaBlobUrl && !recording && (
            <AudioPlayer src={mediaBlobUrl} />
          )}

          <div className="flex justify-center">
            {!recording && !mediaBlob ? (
              <button onClick={startRecording} data-record-start
                aria-label={responseType === 'video' ? 'Start video recording' : 'Start voice recording'}
                className="w-16 h-16 rounded-full bg-red-500/80 hover:bg-red-500 border-4 border-red-400/30 flex items-center justify-center transition-all hover:scale-105">
                <div className="w-6 h-6 bg-white rounded-full" />
              </button>
            ) : recording ? (
              <button onClick={stopRecording} data-record-stop aria-label="Stop recording"
                className="w-16 h-16 rounded-full bg-red-600 animate-pulse border-4 border-red-400/30 flex items-center justify-center">
                <div className="w-6 h-6 bg-white rounded-sm" />
              </button>
            ) : (
              <div className="flex gap-2 w-full">
                <button onClick={() => setMediaBlob(null)} disabled={submitting}
                  className="flex-1 py-2 bg-forest-800 text-earth-400 rounded-lg text-sm hover:bg-forest-600 transition-colors">
                  Re-record
                </button>
                <button onClick={handleSubmit} disabled={submitting} data-send
                  className="flex-1 py-2 bg-gold-500 text-forest-900 font-medium rounded-lg text-sm hover:bg-gold-400 transition-colors disabled:opacity-50 relative overflow-hidden">
                  {submitting && uploadProgress < 100 && (
                    <div className="absolute bottom-0 left-0 h-1 bg-forest-900/30 w-full">
                      <div className="h-full bg-forest-900 transition-all duration-300" style={{ width: `${uploadProgress}%` }} />
                    </div>
                  )}
                  {submitting ? `${uploadProgress}%` : 'Send'}
                </button>
              </div>
            )}
          </div>

          {!recording && !mediaBlob && (
            <p className="text-center text-earth-600 text-xs">
              {responseType === 'video' ? 'Tap the red button to record' : 'Tap the red button to record your voice'}
            </p>
          )}
          {recording && <p className="text-center text-red-400 text-xs animate-pulse">● Recording...</p>}
        </div>
      )}

      <button onClick={onCancel} disabled={submitting}
        className="mt-3 w-full text-earth-600 text-xs py-1 hover:text-earth-400 transition-colors">
        Cancel
      </button>
    </div>
  );
}
