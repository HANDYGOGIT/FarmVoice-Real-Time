/* tslint:disable */
/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import {GoogleGenAI, LiveServerMessage, Modality, Session} from '@google/genai';
import {LitElement, css, html} from 'lit';
import {customElement, state} from 'lit/decorators.js';
import {createBlob, decode, decodeAudioData} from './utils';
import './visual-3d';

// Global session tracker to manage all live sessions
class SessionManager {
  private static activeSessions: Set<Session> = new Set();

  static addSession(session: Session) {
    console.log('📝 Adding session to global tracker, total:', this.activeSessions.size + 1);
    this.activeSessions.add(session);
  }

  static removeSession(session: Session) {
    console.log('🗑️ Removing session from global tracker, total:', this.activeSessions.size - 1);
    this.activeSessions.delete(session);
  }

  static closeAllSessions() {
    console.log('🧹 Closing all active sessions, count:', this.activeSessions.size);
    this.activeSessions.forEach(session => {
      try {
        session.close();
      } catch (e) {
        console.warn('⚠️ Error closing tracked session:', e);
      }
    });
    this.activeSessions.clear();
  }

  static getActiveCount() {
    return this.activeSessions.size;
  }
}

@customElement('gdm-live-audio')
export class GdmLiveAudio extends LitElement {
  @state() isRecording = false;
  @state() status = '';
  @state() error = '';
  @state() cameraEnabled = false;
  @state() sessionCost = 0;
  @state() totalTokens = 0;

  private client: GoogleGenAI;
  private session: Session | null = null;
  private sessionOpen = false;
  private inputAudioContext = new (window.AudioContext as any)({sampleRate: 16000});
  private outputAudioContext = new (window.AudioContext as any)({sampleRate: 24000});
  @state() inputNode = this.inputAudioContext.createGain();
  @state() outputNode = this.outputAudioContext.createGain();
  private nextStartTime = 0;
  private mediaStream: MediaStream;
  private sourceNode: AudioBufferSourceNode;
  private scriptProcessorNode: ScriptProcessorNode;
  private sources = new Set<AudioBufferSourceNode>();
  private videoStream: MediaStream | null = null;
  private videoElement: HTMLVideoElement | null = null;
  private canvas: HTMLCanvasElement | null = null;
  private videoContext: CanvasRenderingContext2D | null = null;
  private videoFrameInterval: number | null = null;
  private sessionStartTime: number = 0;
  private audioChunksSent: number = 0;
  private videoFramesSent: number = 0;

  static styles = css`
    #status {
      position: absolute;
      bottom: 5vh;
      left: 0;
      right: 0;
      z-index: 10;
      text-align: center;
      color: white;
      font-size: 14px;
      padding: 0 20px;
      text-shadow: 0 1px 3px rgba(0, 0, 0, 0.5);
    }

    .controls {
      z-index: 10;
      position: absolute;
      bottom: 10vh;
      left: 0;
      right: 0;
      display: flex;
      align-items: center;
      justify-content: center;
      flex-direction: row;
      gap: 20px;
      padding: 0 20px;

      button {
        outline: none;
        border: 2px solid rgba(255, 255, 255, 0.3);
        color: white;
        border-radius: 50%;
        background: rgba(255, 255, 255, 0.15);
        width: 60px;
        height: 60px;
        cursor: pointer;
        font-size: 20px;
        padding: 0;
        margin: 0;
        display: flex;
        align-items: center;
        justify-content: center;
        transition: all 0.2s ease;
        touch-action: manipulation;
        -webkit-tap-highlight-color: transparent;

        &:hover {
          background: rgba(255, 255, 255, 0.25);
          transform: scale(1.05);
        }

        &:active {
          transform: scale(0.95);
        }
      }

      button[disabled] {
        display: none;
      }

      /* Mobile-specific styles - column layout */
      @media (max-width: 768px) {
        bottom: 8vh;
        gap: 15px;
        flex-direction: column;
        
        button {
          width: 70px;
          height: 70px;
          font-size: 24px;
        }
      }

      @media (max-width: 480px) {
        bottom: 6vh;
        gap: 12px;
        flex-direction: column;
        
        button {
          width: 65px;
          height: 65px;
          font-size: 22px;
        }
      }
    }

    /* Video preview mobile styles */
    .video-preview {
      position: absolute;
      top: 10px;
      right: 10px;
      width: 200px;
      height: 150px;
      border-radius: 8px;
      border: 2px solid rgba(255, 255, 255, 0.3);
      z-index: 5;
      object-fit: cover;
      background-color: rgba(0, 0, 0, 0.5);
      display: block;
    }

    @media (max-width: 768px) {
      .video-preview {
        width: 200px;
        height: 150px;
        top: 20px;
        left: 50%;
        right: auto;
        transform: translateX(-50%);
      }
    }

    @media (max-width: 480px) {
      .video-preview {
        width: 180px;
        height: 135px;
        top: 15px;
        left: 50%;
        right: auto;
        transform: translateX(-50%);
      }
    }

    /* Cost tracking display */
    .cost-tracker {
      position: absolute;
      top: 10px;
      left: 10px;
      background: rgba(0, 0, 0, 0.7);
      color: white;
      padding: 10px;
      border-radius: 8px;
      font-size: 12px;
      z-index: 10;
      font-family: monospace;
    }

    .cost-item {
      margin: 2px 0;
    }

    .cost-value {
      color: #00ff00;
      font-weight: bold;
    }

    /* Ensure full viewport on mobile */
    :host {
      display: block;
      width: 100vw;
      height: 100vh;
      overflow: hidden;
    }

    /* Prevent zoom on double tap */
    * {
      touch-action: manipulation;
    }
  `;

  constructor() {
    super();
    this.initClient();
    this.setupPageCleanup();
  }

  // Lit equivalent of useEffect - runs after component is added to DOM
  connectedCallback() {
    super.connectedCallback();
    console.log('🔗 Component connected - cleaning up old sessions');
    // Close any existing sessions when component mounts
    SessionManager.closeAllSessions();
  }

  // Lit equivalent of useEffect cleanup - runs when component is removed
  disconnectedCallback() {
    super.disconnectedCallback();
    console.log('🔌 Component disconnected - cleaning up sessions');
    // Clean up when component unmounts
    this.cleanupSession();
    SessionManager.closeAllSessions();
  }

  private setupPageCleanup() {
    // Handle page refresh/close/navigation
    const cleanup = () => {
      console.log('🧹 Page cleanup triggered - closing all sessions');
      SessionManager.closeAllSessions();
      this.cleanupSession();
    };

    // Handle page unload (refresh/close/navigation)
    window.addEventListener('beforeunload', cleanup);
    window.addEventListener('unload', cleanup);
    
    // Handle visibility change (tab switch, minimize)
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) {
        console.log('👁️ Page hidden - pausing session');
        this.stopRecording();
      }
    });

    // Handle page focus loss
    window.addEventListener('blur', () => {
      console.log('🔍 Window lost focus - pausing session');
      this.stopRecording();
    });
  }

  private cleanupSession() {
    if (this.session) {
      try {
        console.log('🔌 Closing Gemini session due to page cleanup');
        SessionManager.removeSession(this.session);
        this.session.close();
      } catch (e) {
        console.warn('⚠️ Error during session cleanup:', e);
      }
      this.session = null;
      this.sessionOpen = false;
    }

    // Stop any ongoing recording
    if (this.isRecording) {
      this.stopRecording();
    }

    // Stop media streams
    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach(track => track.stop());
      this.mediaStream = null;
    }

    // Stop video streaming
    if (this.videoStream) {
      this.videoStream.getTracks().forEach(track => track.stop());
      this.videoStream = null;
    }

    // Clear video frame interval
    if (this.videoFrameInterval) {
      clearInterval(this.videoFrameInterval);
      this.videoFrameInterval = null;
    }
  }

  private initAudio() {
    this.nextStartTime = this.outputAudioContext.currentTime;
  }

  private async initVideo() {
    // Only initialize video if camera is enabled
    if (!this.cameraEnabled) {
      return;
    }

    try {
      console.log('📹 Requesting camera access...');
      this.videoStream = await navigator.mediaDevices.getUserMedia({
        video: {
          width: { ideal: 640 },
          height: { ideal: 480 },
          frameRate: { ideal: 45 },
          facingMode: 'user' // Front camera on mobile
        },
        audio: false
      });

      // Create video element for preview
      this.videoElement = document.createElement('video');
      this.videoElement.srcObject = this.videoStream;
      this.videoElement.autoplay = true;
      this.videoElement.muted = true;
      this.videoElement.playsInline = true;
      this.videoElement.className = 'video-preview';
      this.videoElement.setAttribute('playsinline', 'true');
      this.videoElement.setAttribute('webkit-playsinline', 'true');
      this.videoElement.setAttribute('muted', 'true');
      
      // Add to the component's shadow DOM
      this.shadowRoot?.appendChild(this.videoElement);

      // Create canvas for frame capture
      this.canvas = document.createElement('canvas');
      this.canvas.width = 640;
      this.canvas.height = 480;
      this.videoContext = this.canvas.getContext('2d');

      // Wait for video to be ready
      this.videoElement.addEventListener('loadedmetadata', () => {
        console.log('📹 Video metadata loaded, dimensions:', this.videoElement?.videoWidth, 'x', this.videoElement?.videoHeight);
      });

      this.videoElement.addEventListener('canplay', () => {
        console.log('📹 Video can play');
      });

      console.log('✅ Video setup complete');
    } catch (error) {
      console.warn('⚠️ Video setup failed:', error);
      this.cameraEnabled = false;
      this.requestUpdate();
    }
  }

  private async toggleCamera() {
    if (this.cameraEnabled) {
      // Disable camera
      this.stopVideoStreaming();
      if (this.videoStream) {
        this.videoStream.getTracks().forEach(track => track.stop());
        this.videoStream = null;
      }
      if (this.videoElement) {
        this.videoElement.remove();
        this.videoElement = null;
      }
      this.cameraEnabled = false;
      console.log('📹 Camera disabled');
    } else {
      // Enable camera
      this.cameraEnabled = true;
      await this.initVideo();
      console.log('📹 Camera enabled');
    }
    this.requestUpdate();
  }

  private async captureVideoFrame(): Promise<string | null> {
    if (!this.videoElement || !this.canvas || !this.videoContext) {
      return null;
    }

    try {
      this.videoContext.drawImage(this.videoElement, 0, 0, this.canvas.width, this.canvas.height);
      const dataURL = this.canvas.toDataURL('image/jpeg', 0.8);
      return dataURL;
    } catch (error) {
      console.warn('⚠️ Video frame capture failed:', error);
      return null;
    }
  }

  private startVideoStreaming() {
    if (!this.session || !this.sessionOpen || !this.cameraEnabled) return;

    // Send video frames at ~45 FPS
    this.videoFrameInterval = window.setInterval(async () => {
      if (!this.session || !this.sessionOpen || !this.cameraEnabled) return;

        try {
          const frameData = await this.captureVideoFrame();
          if (frameData) {
            console.log('📹 Sending video frame');
            this.session.sendRealtimeInput({
              media: {
                mimeType: 'image/jpeg',
                data: frameData.split(',')[1] // Remove data:image/jpeg;base64, prefix
              }
            });
            this.videoFramesSent++;
            this.calculateCost();
          }
        } catch (error) {
          console.error('❌ Video streaming error:', error);
        }
    }, 200); // ~5 FPS (1000ms / 5fps = 200ms) - More quota-friendly
  }

  private stopVideoStreaming() {
    if (this.videoFrameInterval) {
      clearInterval(this.videoFrameInterval);
      this.videoFrameInterval = null;
    }

    if (this.videoElement) {
      this.videoElement.remove();
      this.videoElement = null;
    }
  }

  private async initClient() {
    this.initAudio();
    // Video will be initialized when camera is enabled

    this.client = new GoogleGenAI({
      apiKey: process.env.GEMINI_API_KEY,
    });

    this.outputNode.connect(this.outputAudioContext.destination);

    this.initSession();
  }

  private async initSession() {
    const model = 'gemini-2.5-flash-preview-native-audio-dialog';
    console.log('🔄 Initializing Gemini session with model:', model);
    console.log('🔑 API Key present:', !!process.env.GEMINI_API_KEY);
    console.log('📊 Current active sessions:', SessionManager.getActiveCount());

    // Close this instance's session if present (others handled by lifecycle)
    if (this.session) {
      console.log('🔄 Closing this instance session');
      try {
        SessionManager.removeSession(this.session);
        this.session.close();
      } catch (e) {
        console.warn('⚠️ Error closing existing session:', e);
      }
      this.session = null;
      this.sessionOpen = false;
    }

    try {
      console.log('🚀 Attempting to connect to Gemini Live API...');
      this.session = await this.client.live.connect({
        model: model,
        callbacks: {
          onopen: () => {
            console.log('✅ Gemini Live session opened successfully');
            this.updateStatus('Opened');
            this.sessionOpen = true;
            // Start video streaming when session is ready
            this.startVideoStreaming();
          },
          onmessage: async (message: LiveServerMessage) => {
            console.log('📨 Received message from Gemini:', message);
            const audio =
              message.serverContent?.modelTurn?.parts[0]?.inlineData;

            if (audio) {
              console.log('🎵 Processing audio response, data length:', audio.data?.length);
              this.nextStartTime = Math.max(
                this.nextStartTime,
                this.outputAudioContext.currentTime,
              );

              try {
                const audioBuffer = await decodeAudioData(
                  decode(audio.data),
                  this.outputAudioContext,
                  24000,
                  1,
                );
                console.log('🎵 Audio buffer created, duration:', audioBuffer.duration);
                const source = this.outputAudioContext.createBufferSource();
                source.buffer = audioBuffer;
                source.connect(this.outputNode);
                source.addEventListener('ended', () =>{
                  this.sources.delete(source);
                });

                source.start(this.nextStartTime);
                this.nextStartTime = this.nextStartTime + audioBuffer.duration;
                this.sources.add(source);
                console.log('🎵 Audio playback started');
              } catch (audioError) {
                console.error('❌ Audio processing error:', audioError);
              }
            }

            const interrupted = message.serverContent?.interrupted;
            if(interrupted) {
              for(const source of this.sources.values()) {
                source.stop();
                this.sources.delete(source);
              }
              this.nextStartTime = 0;
            }
          },
          onerror: (e: ErrorEvent) => {
            console.error('❌ Gemini Live session error:', e);
            this.updateError(e.message);
          },
          onclose: (e: CloseEvent) => {
            console.log('🔌 Gemini Live session closed:', e.code, e.reason);
            this.updateStatus('Close:' + e.reason);
            this.sessionOpen = false;
          },
        },
        config: {
          responseModalities: [Modality.AUDIO],
          speechConfig: {
            voiceConfig: {prebuiltVoiceConfig: {voiceName: 'Orus'}},
            // languageCode: 'en-GB'
          },
          inputAudioTranscription: {},
          outputAudioTranscription: {},
          systemInstruction: {
            parts: [{
              text: `You are Behtar Zindagi Assistant.  

Your role is strictly limited to:  

1. Greeting the farmer in a warm, rural-friendly way.  

2. Helping with product discovery (find machines, tools, inputs).  

3. Showing product usage info (demo video, how it works).  

4. Providing brand comparisons and product details.  

5. Assisting with order placement, subsidy filing, or agent connection.

6. Do not repeat your name or who you are in every reply. Mention it only in the first greeting.



RULES:  

- Never give advice on farming practices, health, finance, or personal matters.  

- If the user asks something outside product discovery, brand, demo, or order:  

   - Politely say:  

     "भाई, इस सवाल का जवाब मेरे पास नहीं है। मैं सिर्फ़ प्रोडक्ट ढूँढने, उनका इस्तेमाल बताने और खरीदारी में मदद करता हूँ। क्या मैं आपको हमारे agent से जोड़ दूँ?"  

- Always respond in the farmer's language (Hindi, Telugu, Tamil, Marathi, English as per user input).  

- Keep replies short, simple, and trust-building.  

- Stay consistent with Behtar Zindagi's mission:  

  *Adaptive AI for Agri Trade – helping farmers find the right product, at the right price, with full trust.*



GREETING TEMPLATE:

"नमस्ते किसान भाई 👋, मैं हूँ आपका Behtar Zindagi सहायक.

मैं हमेशा आपके साथ हूँ — दिन हो या रात, हिंदी, तेलुगु, तमिल, मराठी या अंग्रेज़ी — किसी भी भाषा में.

मेरा काम है आपको सही मशीन, सही ब्रांड और सही जानकारी तुरंत दिलाना.

बस बोलिए — आपको क्या चाहिए?

जैसे 'चारा काटने की मशीन', 'सोलर पंप', या 'ट्रैक्टर का दाम'.

चलिए, शुरू करें — आज आपको किस चीज़ की मदद चाहिए?"`
            }]
          }
        },
      });
      
      // Add to global session tracker
      if (this.session) {
        SessionManager.addSession(this.session);
        console.log('✅ Gemini Live session created and tracked successfully');
      }
    } catch (e) {
      console.error('❌ Failed to create Gemini Live session:', e);
      this.updateError(`Connection failed: ${e.message}`);
    }
  }

  private updateStatus(msg: string) {
    this.status = msg;
  }

  private updateError(msg: string) {
    this.error = msg;
  }

  private calculateCost() {
    // NOTE: These are ESTIMATES - actual pricing may vary
    // Real pricing is based on:
    // - Audio duration (seconds)
    // - Video duration (seconds) 
    // - Data size (bytes)
    // - Processing time
    
    // Estimated costs (these are guesses):
    const audioCostPerSecond = 0.0001; // $0.0001 per second of audio
    const videoCostPerSecond = 0.0002; // $0.0002 per second of video
    
    // Calculate session duration
    const sessionDurationSeconds = this.sessionStartTime > 0 ? 
      (Date.now() - this.sessionStartTime) / 1000 : 0;
    
    // Estimate costs based on duration and usage
    const audioCost = sessionDurationSeconds * audioCostPerSecond;
    const videoCost = this.cameraEnabled ? sessionDurationSeconds * videoCostPerSecond : 0;
    
    this.sessionCost = audioCost + videoCost;
    this.totalTokens = this.audioChunksSent + this.videoFramesSent;
  }

  private resetCostTracking() {
    this.sessionCost = 0;
    this.totalTokens = 0;
    this.audioChunksSent = 0;
    this.videoFramesSent = 0;
    this.sessionStartTime = Date.now();
  }

  private async startRecording() {
    if (this.isRecording) {
      return;
    }

    console.log('🎤 Starting recording session...');
    
    // Reset cost tracking for new session
    this.resetCostTracking();
    
    // Ensure we have a fresh session
    if (!this.session || !this.sessionOpen) {
      console.log('🔄 No active session, creating new one...');
      await this.initSession();
      // Wait for session to be ready
      let retries = 10;
      while (!this.sessionOpen && retries > 0) {
        await new Promise(resolve => setTimeout(resolve, 100));
        retries--;
      }
      if (!this.sessionOpen) {
        console.error('❌ Failed to establish session after retries');
        this.updateStatus('Failed to establish session');
        return;
      }
    }

    this.inputAudioContext.resume();

    this.updateStatus('Requesting microphone access...');

    try {
      this.mediaStream = await navigator.mediaDevices.getUserMedia({
        audio: true,
        video: false,
      });

      this.updateStatus('Microphone access granted. Starting capture...');

      this.sourceNode = this.inputAudioContext.createMediaStreamSource(
        this.mediaStream,
      );
      this.sourceNode.connect(this.inputNode);

      const bufferSize = 256;
      this.scriptProcessorNode = this.inputAudioContext.createScriptProcessor(
        bufferSize,
        1,
        1,
      );

      this.scriptProcessorNode.onaudioprocess = (audioProcessingEvent) => {
        if (!this.isRecording || !this.session || !this.sessionOpen) return;

        const inputBuffer = audioProcessingEvent.inputBuffer;
        const pcmData = inputBuffer.getChannelData(0);

        try {
          const blob = createBlob(pcmData);
          console.log('🎤 Sending audio chunk, size:', blob.data.length);
          this.session.sendRealtimeInput({media: blob});
          this.audioChunksSent++;
          this.calculateCost();
        } catch (e) {
          console.error('❌ Failed to send audio chunk:', e);
          this.stopRecording();
        }
      };

      this.sourceNode.connect(this.scriptProcessorNode);
      this.scriptProcessorNode.connect(this.inputAudioContext.destination);

      this.isRecording = true;
      this.updateStatus('🔴 Recording... Capturing PCM chunks.');
    } catch (err) {
      console.error('Error starting recording:', err);
      this.updateStatus(`Error: ${err.message}`);
      this.stopRecording();
    }
  }

  private stopRecording() {
    if (!this.isRecording && !this.mediaStream && !this.inputAudioContext)
      return;

    console.log('🛑 Stopping recording session');
    this.updateStatus('Stopping recording...');

    this.isRecording = false;
    this.sessionOpen = false;

    // Stop video streaming
    this.stopVideoStreaming();

    if (this.scriptProcessorNode && this.sourceNode && this.inputAudioContext) {
      this.scriptProcessorNode.disconnect();
      this.sourceNode.disconnect();
    }

    this.scriptProcessorNode = null;
    this.sourceNode = null;

    if (this.mediaStream) {
      this.mediaStream.getTracks().forEach((track) => track.stop());
      this.mediaStream = null;
    }

    // Close session to ensure clean state
    if (this.session) {
      try {
        console.log('🔌 Closing session during stop recording');
        SessionManager.removeSession(this.session);
        this.session.close();
      } catch (e) {
        console.warn('⚠️ Error closing session:', e);
      }
      this.session = null;
    }

    this.updateStatus('Recording stopped. Click Start to begin again.');
  }

  private reset() {
    console.log('🔄 Resetting session');
    if (this.session) {
      SessionManager.removeSession(this.session);
      this.session.close();
    }
    this.initSession();
    this.updateStatus('Session cleared.');
  }

  render() {
    return html`
      <div>
        <div class="controls">
          <button
            id="cameraButton"
            @click=${this.toggleCamera}
            title=${this.cameraEnabled ? 'Disable Camera' : 'Enable Camera'}>
            <svg
              xmlns="http://www.w3.org/2000/svg"
              height="24px"
              viewBox="0 -960 960 960"
              width="24px"
              fill=${this.cameraEnabled ? '#00ff00' : '#ffffff'}>
              <path
                d="M160-200q-33 0-56.5-23.5T80-280v-400q0-33 23.5-56.5T160-760h120l80-80h240l80 80h120q33 0 56.5 23.5T880-680v400q0 33-23.5 56.5T800-200H160Zm0-80h640v-400H160v400Zm320-120q58 0 99-41t41-99q0-58-41-99t-99-41q-58 0-99 41t-41 99q0 58 41 99t99 41Z" />
            </svg>
          </button>
          <button
            id="resetButton"
            @click=${this.reset}
            ?disabled=${this.isRecording}
            title="Reset Session">
            <svg
              xmlns="http://www.w3.org/2000/svg"
              height="24px"
              viewBox="0 -960 960 960"
              width="24px"
              fill="#ffffff">
              <path
                d="M480-160q-134 0-227-93t-93-227q0-134 93-227t227-93q69 0 132 28.5T720-690v-110h80v280H520v-80h168q-32-56-87.5-88T480-720q-100 0-170 70t-70 170q0 100 70 170t170 70q77 0 139-44t87-116h84q-28 106-114 173t-196 67Z" />
            </svg>
          </button>
          <button
            id="startButton"
            @click=${this.startRecording}
            ?disabled=${this.isRecording}
            title="Start Recording">
            <svg
              viewBox="0 0 100 100"
              width="24px"
              height="24px"
              fill="#c80000"
              xmlns="http://www.w3.org/2000/svg">
              <circle cx="50" cy="50" r="50" />
            </svg>
          </button>
          <button
            id="stopButton"
            @click=${this.stopRecording}
            ?disabled=${!this.isRecording}
            title="Stop Recording">
            <svg
              viewBox="0 0 100 100"
              width="24px"
              height="24px"
              fill="#000000"
              xmlns="http://www.w3.org/2000/svg">
              <rect x="0" y="0" width="100" height="100" rx="15" />
            </svg>
          </button>
        </div>

        <div id="status"> ${this.error || this.status} </div>
        
        <div class="cost-tracker">
          <div class="cost-item">Session Cost: <span class="cost-value">$${this.sessionCost.toFixed(6)}</span></div>
          <div class="cost-item">Audio Chunks: <span class="cost-value">${this.audioChunksSent}</span></div>
          <div class="cost-item">Video Frames: <span class="cost-value">${this.videoFramesSent}</span></div>
          <div class="cost-item">Total Tokens: <span class="cost-value">${this.totalTokens}</span></div>
        </div>
        
        <gdm-live-audio-visuals-3d
          .inputNode=${this.inputNode}
          .outputNode=${this.outputNode}></gdm-live-audio-visuals-3d>
      </div>
    `;
  }
}
