import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Mic,
  MicOff,
  PhoneIncoming,
  PhoneOff,
  RefreshCw,
  User,
  Video,
  VideoOff,
  Wifi,
} from 'lucide-react';
import type { Order } from '../types/order';
import {
  createVcPeerConnection,
  endOrderVideoCallInFirestore,
  LiveOrderVcSnapshot,
  markOrderVideoCallConnectedInFirestore,
  rejectOrderVideoCallInFirestore,
  startOrderVideoCallInFirestore,
  subscribeOrderForVideoCall,
  subscribeVcCandidates,
  subscribeVcSession,
  syncReceiverPhotoToOrderVc,
  VcDebugStage,
  writeVcAnswerToFirestore,
  writeVcIceCandidateToFirestore,
  writeVcOfferToFirestore,
} from '../services/videoCallService';
import { isSafeImageSrc } from './MubaJekLogo';

export interface OutgoingVideoCallRequest {
  order: Order;
  nonce: number;
}

interface OrderVideoCallModalProps {
  orders: Order[];
  localUid: string;
  localRole: 'driver' | 'customer';
  localPhotoFallback?: string;
  outgoingRequest: OutgoingVideoCallRequest | null;
  onClearOutgoingRequest: () => void;
}

function formatCallDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function OrderVideoCallModal({
  orders,
  localUid,
  localRole,
  localPhotoFallback,
  outgoingRequest,
  onClearOutgoingRequest,
}: OrderVideoCallModalProps) {
  const [activeOrderId, setActiveOrderId] = useState<string | null>(null);
  const [activeCallId, setActiveCallId] = useState<string | null>(null);
  const [callRole, setCallRole] = useState<'caller' | 'receiver' | null>(null);
  const [incomingOrder, setIncomingOrder] = useState<Order | null>(null);

  const [liveOrder, setLiveOrder] = useState<LiveOrderVcSnapshot | null>(null);
  const [debugStage, setDebugStage] =
    useState<VcDebugStage>('Menunggu lawan...');
  const [turnActive, setTurnActive] = useState<boolean>(false);
  const [retryAttempt, setRetryAttempt] = useState<number>(0);
  const [mediaError, setMediaError] = useState<string>('');

  const [isMicMuted, setIsMicMuted] = useState<boolean>(false);
  const [isCamOff, setIsCamOff] = useState<boolean>(false);
  const [durationSec, setDurationSec] = useState<number>(0);
  const [isConnected, setIsConnected] = useState<boolean>(false);

  const [localStreamVersion, setLocalStreamVersion] = useState<number>(0);
  const [remoteStreamVersion, setRemoteStreamVersion] = useState<number>(0);
  const [preferFullScreenRemote, setPreferFullScreenRemote] =
    useState<boolean>(false);
  const [isRemoteRatioMatch916, setIsRemoteRatioMatch916] =
    useState<boolean>(false);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);

  const restartCountRef = useRef<number>(0);
  const handledOfferRestartRef = useRef<number>(-1);
  const handledAnswerRestartRef = useRef<number>(-1);
  const addedCandidateIdsRef = useRef<Set<string>>(new Set());
  const pendingIceCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const dismissedCallIdsRef = useRef<Set<string>>(new Set());
  const lastHandledNonceRef = useRef<number>(0);
  const retryTimerRef = useRef<number | null>(null);
  const closeTimeoutRef = useRef<number | null>(null);
  const isConnectedRef = useRef<boolean>(false);
  const activeCallIdRef = useRef<string | null>(null);
  const activeOrderIdRef = useRef<string | null>(null);
  const callRoleRef = useRef<'caller' | 'receiver' | null>(null);
  const callerIdRef = useRef<string>('');
  const receiverIdRef = useRef<string>('');
  const vcEndedHandledRef = useRef<boolean>(false);

  useEffect(() => {
    isConnectedRef.current = isConnected;
  }, [isConnected]);

  useEffect(() => {
    activeCallIdRef.current = activeCallId;
  }, [activeCallId]);

  useEffect(() => {
    activeOrderIdRef.current = activeOrderId;
  }, [activeOrderId]);

  useEffect(() => {
    callRoleRef.current = callRole;
  }, [callRole]);

  const stopRingtoneRef = useRef<(() => void) | null>(null);

  const stopIncomingRingtone = useCallback(() => {
    if (stopRingtoneRef.current) {
      stopRingtoneRef.current();
      stopRingtoneRef.current = null;
    }
  }, []);

  const startIncomingRingtone = useCallback(() => {
    stopIncomingRingtone();
    try {
      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (!AudioCtx) return;
      const ctx = new AudioCtx();
      let stopped = false;

      const playBeep = () => {
        if (stopped) return;
        try {
          if (ctx.state === 'suspended') {
            void ctx.resume();
          }
          const osc = ctx.createOscillator();
          const gain = ctx.createGain();
          osc.type = 'sine';
          osc.frequency.setValueAtTime(660, ctx.currentTime);
          osc.frequency.setValueAtTime(880, ctx.currentTime + 0.16);
          gain.gain.setValueAtTime(0.08, ctx.currentTime);
          gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.42);
          osc.connect(gain);
          gain.connect(ctx.destination);
          osc.start();
          osc.stop(ctx.currentTime + 0.45);
        } catch {
          // Ignore audio autoplay block
        }
      };

      playBeep();
      const intervalId = window.setInterval(playBeep, 1800);
      stopRingtoneRef.current = () => {
        stopped = true;
        window.clearInterval(intervalId);
        void ctx.close().catch(() => {});
      };
    } catch {
      // Ignore audio errors
    }
  }, [stopIncomingRingtone]);

  const clearTimers = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
      retryTimerRef.current = null;
    }
    if (closeTimeoutRef.current !== null) {
      window.clearTimeout(closeTimeoutRef.current);
      closeTimeoutRef.current = null;
    }
  }, []);

  const cleanupMediaAndPeer = useCallback(() => {
    clearTimers();
    stopIncomingRingtone();
    if (pcRef.current) {
      try {
        pcRef.current.onicecandidate = null;
        pcRef.current.ontrack = null;
        pcRef.current.oniceconnectionstatechange = null;
        pcRef.current.onconnectionstatechange = null;
        pcRef.current.close();
      } catch {
        // Ignore close errors
      }
      pcRef.current = null;
    }
    if (localStreamRef.current) {
      localStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore stop errors
        }
      });
      localStreamRef.current = null;
    }
    if (remoteStreamRef.current) {
      remoteStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore stop errors
        }
      });
      remoteStreamRef.current = null;
    }
    pendingIceCandidatesRef.current = [];
    addedCandidateIdsRef.current.clear();
    handledOfferRestartRef.current = -1;
    handledAnswerRestartRef.current = -1;
    restartCountRef.current = 0;
  }, [clearTimers, stopIncomingRingtone]);

  const closeModalFully = useCallback(() => {
    cleanupMediaAndPeer();
    setActiveOrderId(null);
    setActiveCallId(null);
    setCallRole(null);
    setLiveOrder(null);
    setIncomingOrder(null);
    setIsConnected(false);
    setDurationSec(0);
    setRetryAttempt(0);
    setTurnActive(false);
    setIsMicMuted(false);
    setIsCamOff(false);
    setMediaError('');
    setDebugStage('Menunggu lawan...');
    setPreferFullScreenRemote(false);
    setIsRemoteRatioMatch916(false);
    vcEndedHandledRef.current = false;
    onClearOutgoingRequest();
  }, [cleanupMediaAndPeer, onClearOutgoingRequest]);

  // Attach local & remote MediaStreams reliably for Android Chrome
  useEffect(() => {
    const videoEl = localVideoRef.current;
    const stream = localStreamRef.current;
    if (videoEl && stream && videoEl.srcObject !== stream) {
      videoEl.srcObject = stream;
      void videoEl.play().catch(() => {});
    }
  }, [localStreamVersion, activeOrderId, isConnected, isCamOff]);

  useEffect(() => {
    const videoEl = remoteVideoRef.current;
    const stream = remoteStreamRef.current;
    if (videoEl && stream && videoEl.srcObject !== stream) {
      videoEl.srcObject = stream;
      void videoEl.play().catch(() => {});
    }
  }, [remoteStreamVersion, activeOrderId, isConnected]);

  const checkRemoteAspectRatioMatchesScreen = useCallback(() => {
    const el = remoteVideoRef.current;
    if (!el || !el.videoWidth || !el.videoHeight) {
      setIsRemoteRatioMatch916(false);
      return;
    }
    const videoRatio = el.videoWidth / el.videoHeight;
    const screenRatio =
      window.innerHeight > 0 ? window.innerWidth / window.innerHeight : 0;
    const target916 = 9 / 16;
    const isSender916 = Math.abs(videoRatio - target916) <= 0.08;
    const isScreen916 = Math.abs(screenRatio - target916) <= 0.12;
    setIsRemoteRatioMatch916(isSender916 && isScreen916);
  }, []);

  useEffect(() => {
    window.addEventListener('resize', checkRemoteAspectRatioMatchesScreen);
    return () => {
      window.removeEventListener('resize', checkRemoteAspectRatioMatchesScreen);
    };
  }, [checkRemoteAspectRatioMatchesScreen]);

  // Call duration timer (starts ticking once connected)
  useEffect(() => {
    if (!isConnected || !activeOrderId) return;
    const id = window.setInterval(() => {
      setDurationSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isConnected, activeOrderId]);

  const acquireLocalMedia = useCallback(async (): Promise<MediaStream | null> => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMediaError(
        'Browser ini tidak mendukung akses kamera/mikrofon WebRTC. Gunakan Google Chrome Android/Desktop versi terbaru.'
      );
      return null;
    }

    const attempts: MediaStreamConstraints[] = [
      {
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: {
          width: { ideal: 720, max: 1080 },
          height: { ideal: 1280, max: 1920 },
          aspectRatio: { ideal: 0.5625 },
          frameRate: { ideal: 30 },
          facingMode: 'user',
        },
      },
      {
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
        },
        video: {
          width: { ideal: 720 },
          height: { ideal: 1280 },
          facingMode: 'user',
        },
      },
      { audio: true, video: true },
      { audio: true, video: false },
    ];

    for (const constraints of attempts) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(constraints);
        stream.getVideoTracks().forEach((vt) => {
          try {
            vt.contentHint = 'motion';
          } catch {
            // Ignore unsupported contentHint
          }
        });
        localStreamRef.current = stream;
        setLocalStreamVersion((v) => v + 1);
        setIsMicMuted(false);
        setIsCamOff(stream.getVideoTracks().length === 0);
        if (stream.getVideoTracks().length === 0) {
          setMediaError(
            'Kamera tidak tersedia, panggilan dilanjutkan dengan suara (Audio).'
          );
        } else {
          setMediaError('');
        }
        return stream;
      } catch {
        // Try next constraint fallback
      }
    }

    setMediaError(
      'Izin Kamera & Mikrofon ditolak. Izinkan Kamera dan Mikrofon di Chrome lalu coba lagi.'
    );
    return null;
  }, []);

  const applyHdVideoSenderParameters = useCallback(
    async (pc: RTCPeerConnection, specificSender?: RTCRtpSender) => {
      const senders = specificSender
        ? [specificSender]
        : pc.getSenders().filter((s) => s.track?.kind === 'video');
      for (const sender of senders) {
        try {
          const params = sender.getParameters();
          if (!params.encodings || params.encodings.length === 0) {
            params.encodings = [{}];
          }
          params.degradationPreference = 'maintain-resolution';
          params.encodings = params.encodings.map((enc) => ({
            ...enc,
            maxBitrate: 2500000,
            maxFramerate: 30,
          }));
          await sender.setParameters(params);
        } catch {
          // Ignore if browser rejects setParameters prior to negotiation
        }
      }
    },
    []
  );

  const flushPendingCandidates = useCallback(async (pc: RTCPeerConnection) => {
    if (!pc.remoteDescription) return;
    const queued = [...pendingIceCandidatesRef.current];
    pendingIceCandidatesRef.current = [];
    for (const cand of queued) {
      try {
        await pc.addIceCandidate(new RTCIceCandidate(cand));
      } catch {
        // Ignore stale ICE candidate
      }
    }
  }, []);

  const triggerAutoIceRestart = useCallback(async () => {
    const pc = pcRef.current;
    const orderId = activeOrderIdRef.current;
    const callId = activeCallIdRef.current;
    if (!pc || !orderId || !callId || vcEndedHandledRef.current) return;
    if (isConnectedRef.current) return;

    if (callRoleRef.current === 'caller') {
      const nextRestart = restartCountRef.current + 1;
      if (nextRestart > 6) return;
      restartCountRef.current = nextRestart;
      setRetryAttempt(nextRestart);
      setDebugStage('Menghubungi TURN...');
      try {
        if (typeof pc.restartIce === 'function') {
          pc.restartIce();
        }
        const offer = await pc.createOffer({ iceRestart: true });
        await pc.setLocalDescription(offer);
        await writeVcOfferToFirestore({
          orderId,
          vcCallId: callId,
          callerId: callerIdRef.current || localUid,
          receiverId: receiverIdRef.current,
          offer,
          restartCount: nextRestart,
        });
      } catch {
        // Keep waiting for next cycle
      }
    } else {
      setDebugStage('Menghubungi TURN...');
    }
  }, [localUid]);

  const schedule10sIceRetry = useCallback(() => {
    if (retryTimerRef.current !== null) {
      window.clearTimeout(retryTimerRef.current);
    }
    retryTimerRef.current = window.setTimeout(() => {
      if (!isConnectedRef.current && !vcEndedHandledRef.current) {
        void triggerAutoIceRestart();
        schedule10sIceRetry();
      }
    }, 10000);
  }, [triggerAutoIceRestart]);

  const setupPeerConnection = useCallback(
    (params: {
      orderId: string;
      vcCallId: string;
      role: 'caller' | 'receiver';
      localStream: MediaStream | null;
    }): RTCPeerConnection => {
      if (pcRef.current) {
        try {
          pcRef.current.close();
        } catch {
          // ignore
        }
      }
      const pc = createVcPeerConnection();
      pcRef.current = pc;

      const remoteStream = new MediaStream();
      remoteStreamRef.current = remoteStream;
      setRemoteStreamVersion((v) => v + 1);

      if (params.localStream) {
        params.localStream.getTracks().forEach((track) => {
          const sender = pc.addTrack(track, params.localStream as MediaStream);
          if (track.kind === 'video') {
            void applyHdVideoSenderParameters(pc, sender);
          }
        });
      }

      pc.ontrack = (event) => {
        if (event.streams && event.streams[0]) {
          event.streams[0].getTracks().forEach((t) => {
            if (!remoteStream.getTracks().some((et) => et.id === t.id)) {
              remoteStream.addTrack(t);
            }
          });
        } else if (
          event.track &&
          !remoteStream.getTracks().some((et) => et.id === event.track.id)
        ) {
          remoteStream.addTrack(event.track);
        }
        setRemoteStreamVersion((v) => v + 1);
        if (remoteVideoRef.current) {
          remoteVideoRef.current.srcObject = remoteStream;
          void remoteVideoRef.current.play().catch(() => {});
        }
      };

      pc.onicecandidate = (event) => {
        if (!event.candidate) return;
        const candStr = event.candidate.candidate || '';
        if (candStr.includes('typ relay')) {
          setTurnActive(true);
        }
        void writeVcIceCandidateToFirestore({
          orderId: params.orderId,
          vcCallId: params.vcCallId,
          fromUid: localUid,
          role: params.role,
          candidate: event.candidate,
          restartCount: restartCountRef.current,
        }).catch(() => {});
      };

      const handleConnChange = () => {
        const iceState = pc.iceConnectionState;
        const connState = pc.connectionState;
        if (
          iceState === 'connected' ||
          iceState === 'completed' ||
          connState === 'connected'
        ) {
          if (!isConnectedRef.current) {
            isConnectedRef.current = true;
            setIsConnected(true);
            setDebugStage('Tersambung');
            void applyHdVideoSenderParameters(pc);
            if (retryTimerRef.current !== null) {
              window.clearTimeout(retryTimerRef.current);
              retryTimerRef.current = null;
            }
            void markOrderVideoCallConnectedInFirestore(params.orderId).catch(
              () => {}
            );
          }
        } else if (iceState === 'checking' || connState === 'connecting') {
          if (!isConnectedRef.current) {
            setDebugStage('Menghubungi TURN...');
          }
        } else if (iceState === 'failed' || connState === 'failed') {
          isConnectedRef.current = false;
          setIsConnected(false);
          setDebugStage('Menghubungi TURN...');
          void triggerAutoIceRestart();
        } else if (iceState === 'disconnected') {
          setDebugStage('Menghubungi TURN...');
          schedule10sIceRetry();
        }
      };

      pc.oniceconnectionstatechange = handleConnChange;
      pc.onconnectionstatechange = handleConnChange;

      return pc;
    },
    [
      applyHdVideoSenderParameters,
      localUid,
      schedule10sIceRetry,
      triggerAutoIceRestart,
    ]
  );

  // Detect incoming VC from live orders list
  useEffect(() => {
    if (!localUid || activeOrderId) return;
    const incoming = orders.find(
      (o) =>
        o.vcStatus === 'memanggil' &&
        o.receiverId === localUid &&
        o.callerId !== localUid &&
        o.vcCallId &&
        !dismissedCallIdsRef.current.has(o.vcCallId)
    );
    if (incoming) {
      setIncomingOrder(incoming);
      startIncomingRingtone();
    } else {
      setIncomingOrder(null);
      stopIncomingRingtone();
    }
  }, [
    orders,
    localUid,
    activeOrderId,
    startIncomingRingtone,
    stopIncomingRingtone,
  ]);

  // Handle Outgoing VC Request triggered from DriverPage / CustomerPage button
  useEffect(() => {
    if (
      !outgoingRequest ||
      !localUid ||
      outgoingRequest.nonce === lastHandledNonceRef.current
    ) {
      return;
    }
    lastHandledNonceRef.current = outgoingRequest.nonce;

    const runOutgoing = async () => {
      cleanupMediaAndPeer();
      vcEndedHandledRef.current = false;
      setIncomingOrder(null);
      setIsConnected(false);
      setDurationSec(0);
      setRetryAttempt(0);
      setTurnActive(false);
      setDebugStage('Menunggu lawan...');
      setActiveOrderId(outgoingRequest.order.id);
      setCallRole('caller');

      const stream = await acquireLocalMedia();
      try {
        const started = await startOrderVideoCallInFirestore({
          order: outgoingRequest.order,
          localUid,
          localRole,
          localPhotoFallback,
        });
        callerIdRef.current = started.callerId;
        receiverIdRef.current = started.receiverId;
        setActiveCallId(started.vcCallId);

        const pc = setupPeerConnection({
          orderId: outgoingRequest.order.id,
          vcCallId: started.vcCallId,
          role: 'caller',
          localStream: stream,
        });

        const offer = await pc.createOffer({
          offerToReceiveAudio: true,
          offerToReceiveVideo: true,
        });
        await pc.setLocalDescription(offer);
        await writeVcOfferToFirestore({
          orderId: outgoingRequest.order.id,
          vcCallId: started.vcCallId,
          callerId: started.callerId,
          receiverId: started.receiverId,
          offer,
          restartCount: 0,
        });
        schedule10sIceRetry();
      } catch {
        setMediaError('Gagal memulai panggilan Video Call ke Firebase.');
      }
    };

    void runOutgoing();
  }, [
    outgoingRequest,
    localUid,
    localRole,
    localPhotoFallback,
    cleanupMediaAndPeer,
    acquireLocalMedia,
    setupPeerConnection,
    schedule10sIceRetry,
  ]);

  const handleAcceptIncomingCall = async () => {
    if (!incomingOrder || !incomingOrder.vcCallId) return;
    const targetOrder = incomingOrder;
    const targetCallId = incomingOrder.vcCallId;

    stopIncomingRingtone();
    cleanupMediaAndPeer();
    vcEndedHandledRef.current = false;
    setIncomingOrder(null);
    setIsConnected(false);
    setDurationSec(0);
    setRetryAttempt(0);
    setTurnActive(false);
    setDebugStage('Menghubungi TURN...');
    setActiveOrderId(targetOrder.id);
    setActiveCallId(targetCallId);
    setCallRole('receiver');
    callerIdRef.current = targetOrder.callerId || '';
    receiverIdRef.current = targetOrder.receiverId || localUid;

    const stream = await acquireLocalMedia();
    setupPeerConnection({
      orderId: targetOrder.id,
      vcCallId: targetCallId,
      role: 'receiver',
      localStream: stream,
    });
    void syncReceiverPhotoToOrderVc({
      orderId: targetOrder.id,
      localUid,
      localRole,
      localPhotoFallback,
    }).catch(() => {});
    schedule10sIceRetry();
  };

  const handleRejectIncomingCall = async () => {
    if (!incomingOrder) return;
    const targetOrderId = incomingOrder.id;
    const targetCallId = incomingOrder.vcCallId;
    if (targetCallId) {
      dismissedCallIdsRef.current.add(targetCallId);
    }
    stopIncomingRingtone();
    setIncomingOrder(null);
    try {
      await rejectOrderVideoCallInFirestore(targetOrderId);
    } catch {
      // ignore
    }
  };

  // Live Firestore onSnapshot on the Order document itself (2-way status + live Driver/Customer names & photos)
  useEffect(() => {
    if (!activeOrderId) return;
    const unsub = subscribeOrderForVideoCall(activeOrderId, (snap) => {
      if (!snap) return;
      setLiveOrder(snap);

      if (snap.vcStatus === 'tersambung') {
        if (isConnectedRef.current) {
          setDebugStage('Tersambung');
        }
      } else if (snap.vcStatus === 'ditolak' && !vcEndedHandledRef.current) {
        vcEndedHandledRef.current = true;
        setDebugStage('Ditolak');
        setIsConnected(false);
        cleanupMediaAndPeer();
        closeTimeoutRef.current = window.setTimeout(() => {
          closeModalFully();
        }, 2200);
      } else if (snap.vcStatus === 'selesai' && !vcEndedHandledRef.current) {
        vcEndedHandledRef.current = true;
        setDebugStage('Selesai');
        setIsConnected(false);
        cleanupMediaAndPeer();
        closeTimeoutRef.current = window.setTimeout(() => {
          closeModalFully();
        }, 2200);
      }
    });
    return () => unsub();
  }, [activeOrderId, cleanupMediaAndPeer, closeModalFully]);

  // Live Firestore onSnapshot for Offer / Answer + ICE Candidates
  useEffect(() => {
    if (!activeOrderId || !activeCallId || !callRole) return;

    const unsubSession = subscribeVcSession(
      activeOrderId,
      activeCallId,
      async (session) => {
        const pc = pcRef.current;
        if (!session || !pc || vcEndedHandledRef.current) return;

        callerIdRef.current = session.callerId || callerIdRef.current;
        receiverIdRef.current = session.receiverId || receiverIdRef.current;

        if (callRole === 'receiver' && session.offer?.sdp) {
          const offerRestart = Number(session.offer.restartCount ?? 0);
          if (offerRestart > handledOfferRestartRef.current) {
            handledOfferRestartRef.current = offerRestart;
            restartCountRef.current = Math.max(
              restartCountRef.current,
              offerRestart
            );
            try {
              setDebugStage('Menghubungi TURN...');
              await pc.setRemoteDescription(
                new RTCSessionDescription({
                  type: 'offer',
                  sdp: session.offer.sdp,
                })
              );
              await flushPendingCandidates(pc);
              const answer = await pc.createAnswer();
              await pc.setLocalDescription(answer);
              await writeVcAnswerToFirestore({
                orderId: activeOrderId,
                vcCallId: activeCallId,
                callerId: session.callerId,
                receiverId: session.receiverId,
                answer,
                restartCount: offerRestart,
              });
            } catch {
              // Ignore transient SDP race
            }
          }
        }

        if (callRole === 'caller' && session.answer?.sdp) {
          const answerRestart = Number(session.answer.restartCount ?? 0);
          if (answerRestart > handledAnswerRestartRef.current) {
            handledAnswerRestartRef.current = answerRestart;
            try {
              setDebugStage('Menghubungi TURN...');
              await pc.setRemoteDescription(
                new RTCSessionDescription({
                  type: 'answer',
                  sdp: session.answer.sdp,
                })
              );
              await flushPendingCandidates(pc);
            } catch {
              // Ignore transient SDP race
            }
          }
        }
      }
    );

    const unsubCandidates = subscribeVcCandidates(
      activeOrderId,
      activeCallId,
      async (candidates) => {
        const pc = pcRef.current;
        if (!pc || vcEndedHandledRef.current) return;

        for (const item of candidates) {
          if (!item || !item.id || item.fromUid === localUid) continue;
          if (addedCandidateIdsRef.current.has(item.id)) continue;
          addedCandidateIdsRef.current.add(item.id);

          if (item.candidate?.candidate?.includes('typ relay')) {
            setTurnActive(true);
          }

          if (!pc.remoteDescription) {
            pendingIceCandidatesRef.current.push(item.candidate);
          } else {
            try {
              await pc.addIceCandidate(new RTCIceCandidate(item.candidate));
            } catch {
              // Ignore stale ICE candidate
            }
          }
        }
      }
    );

    return () => {
      unsubSession();
      unsubCandidates();
    };
  }, [activeOrderId, activeCallId, callRole, localUid, flushPendingCandidates]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      cleanupMediaAndPeer();
    };
  }, [cleanupMediaAndPeer]);

  const handleToggleMic = () => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextMuted = !isMicMuted;
    stream.getAudioTracks().forEach((track) => {
      track.enabled = !nextMuted;
    });
    setIsMicMuted(nextMuted);
  };

  const handleToggleCamera = () => {
    const stream = localStreamRef.current;
    if (!stream) return;
    const nextCamOff = !isCamOff;
    stream.getVideoTracks().forEach((track) => {
      track.enabled = !nextCamOff;
    });
    setIsCamOff(nextCamOff);
  };

  const handleHangup = async () => {
    const targetOrderId = activeOrderIdRef.current;
    const targetCallId = activeCallIdRef.current;
    if (targetCallId) {
      dismissedCallIdsRef.current.add(targetCallId);
    }
    vcEndedHandledRef.current = true;
    setDebugStage('Selesai');
    setIsConnected(false);
    cleanupMediaAndPeer();
    if (targetOrderId) {
      try {
        await endOrderVideoCallInFirestore(targetOrderId);
      } catch {
        // Keep closing cleanly
      }
    }
    closeModalFully();
  };

  // Resolve Opponent Name & Photo STRICTLY from live Firestore order snapshot
  const resolvedSource = liveOrder || incomingOrder;
  const opponentName = resolvedSource
    ? localRole === 'driver'
      ? resolvedSource.customerName ||
        (resolvedSource.callerId === resolvedSource.customerUid
          ? resolvedSource.callerName
          : resolvedSource.receiverName) ||
        'Customer MUBA.JEK'
      : resolvedSource.driverName ||
        (resolvedSource.callerId === resolvedSource.driverUid
          ? resolvedSource.callerName
          : resolvedSource.receiverName) ||
        'Driver MUBA.JEK'
    : 'Lawan Bicara';

  const opponentPhoto = resolvedSource
    ? localRole === 'driver'
      ? resolvedSource.customerPhotoUrl ||
        (resolvedSource.callerId === resolvedSource.customerUid
          ? resolvedSource.callerPhotoUrl
          : resolvedSource.receiverPhotoUrl) ||
        ''
      : resolvedSource.driverPhotoUrl ||
        (resolvedSource.callerId === resolvedSource.driverUid
          ? resolvedSource.callerPhotoUrl
          : resolvedSource.receiverPhotoUrl) ||
        ''
    : '';

  const opponentSubLabel =
    localRole === 'driver'
      ? `Customer · Order ${resolvedSource?.orderCode || ''}`
      : `Driver ID: ${liveOrder?.driverUid || incomingOrder?.driverUid || '-'} · ${
          resolvedSource?.orderCode || ''
        }`;

  // 1. Incoming Call Banner / Modal (when receiving call and not yet in active VC screen)
  if (!activeOrderId && incomingOrder) {
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Panggilan Video Call Masuk"
        className="fixed inset-0 z-[130] bg-slate-950/85 backdrop-blur-sm flex items-center justify-center p-4"
      >
        <div className="w-full max-w-sm bg-slate-900 border border-emerald-500/40 rounded-3xl p-6 text-white shadow-2xl space-y-6 text-center">
          <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-emerald-500/20 border border-emerald-400/40 text-emerald-300 text-xs font-bold animate-pulse">
            <PhoneIncoming className="w-3.5 h-3.5" />
            <span>Video Call Masuk (Real-Time)</span>
          </div>

          <div className="flex flex-col items-center space-y-3">
            {isSafeImageSrc(opponentPhoto) ? (
              <img
                src={opponentPhoto}
                alt={opponentName}
                className="w-24 h-24 rounded-full object-cover border-4 border-emerald-400 shadow-lg"
              />
            ) : (
              <div className="w-24 h-24 rounded-full bg-teal-800 border-4 border-emerald-400 flex items-center justify-center shadow-lg">
                <User className="w-11 h-11 text-emerald-200" />
              </div>
            )}
            <div>
              <h2 className="text-xl font-extrabold text-white">
                {opponentName}
              </h2>
              <p className="text-xs text-slate-300 mt-1">{opponentSubLabel}</p>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 pt-2">
            <button
              type="button"
              onClick={() => void handleRejectIncomingCall()}
              className="min-h-[52px] px-4 py-3 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-sm flex items-center justify-center gap-2 transition-colors"
            >
              <PhoneOff className="w-5 h-5" />
              <span>Tolak</span>
            </button>
            <button
              type="button"
              onClick={() => void handleAcceptIncomingCall()}
              className="min-h-[52px] px-4 py-3 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white font-extrabold text-sm flex items-center justify-center gap-2 transition-colors"
            >
              <Video className="w-5 h-5" />
              <span>Terima VC</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!activeOrderId) return null;

  // 2. Fullscreen Active Video Call Screen
  const remoteObjectFit: 'contain' | 'cover' =
    preferFullScreenRemote && isRemoteRatioMatch916 ? 'cover' : 'contain';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Layar Video Call MUBA.JEK"
      className="fixed inset-0 z-[130] bg-black text-white flex flex-col justify-between overflow-hidden"
    >
      {/* Remote Video Background */}
      <div className="relative flex-1 w-full h-full flex items-center justify-center bg-black">
        <video
          id="remoteVideo"
          ref={remoteVideoRef}
          autoPlay
          playsInline
          onLoadedMetadata={checkRemoteAspectRatioMatchesScreen}
          onResize={checkRemoteAspectRatioMatchesScreen}
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: '100vw',
            height: '100dvh',
            objectFit: remoteObjectFit,
            backgroundColor: 'black',
            transform: 'scale(1)',
            zIndex: 0,
          }}
          className={isConnected ? 'opacity-100' : 'opacity-40'}
        />

        {/* Opponent Info Card when video stream is connecting or camera off */}
        {!isConnected && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center px-6 text-center pointer-events-none">
            {isSafeImageSrc(opponentPhoto) ? (
              <img
                src={opponentPhoto}
                alt={opponentName}
                className="w-24 h-24 rounded-full object-cover border-4 border-teal-400 shadow-xl mb-4"
              />
            ) : (
              <div className="w-24 h-24 rounded-full bg-teal-900 border-4 border-teal-400 flex items-center justify-center shadow-xl mb-4">
                <User className="w-11 h-11 text-teal-200" />
              </div>
            )}
            <p className="text-xl font-extrabold text-white drop-shadow">
              {opponentName}
            </p>
            <p className="text-xs text-slate-300 mt-1 drop-shadow">
              {opponentSubLabel}
            </p>
            <p className="mt-3 text-xs font-bold text-amber-300 bg-slate-950/75 px-3.5 py-1.5 rounded-full border border-amber-400/40">
              {debugStage}
            </p>
          </div>
        )}

        {/* Top Bar: Opponent Name + Photo + Duration + Debug Status */}
        <div className="absolute top-0 inset-x-0 z-20 p-4 bg-gradient-to-b from-slate-950/90 via-slate-950/55 to-transparent flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            {isSafeImageSrc(opponentPhoto) ? (
              <img
                src={opponentPhoto}
                alt={opponentName}
                className="w-11 h-11 rounded-full object-cover border-2 border-white/60 shrink-0"
              />
            ) : (
              <div className="w-11 h-11 rounded-full bg-teal-800 border-2 border-white/60 flex items-center justify-center shrink-0">
                <User className="w-5 h-5 text-teal-100" />
              </div>
            )}
            <div className="min-w-0">
              <p className="text-sm sm:text-base font-extrabold text-white truncate">
                {opponentName}
              </p>
              <p className="text-[11px] text-slate-300 truncate">
                {opponentSubLabel}
              </p>
            </div>
          </div>

          <div className="flex flex-col items-end gap-1.5 shrink-0">
            <span className="font-mono text-sm font-extrabold tabular-nums bg-slate-900/90 border border-white/20 px-3 py-1 rounded-full">
              {formatCallDuration(durationSec)}
            </span>
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-slate-900/90 border border-white/15 text-[11px] font-bold">
              <Wifi
                className={`w-3 h-3 ${
                  debugStage === 'Tersambung'
                    ? 'text-emerald-400'
                    : debugStage === 'Ditolak' || debugStage === 'Selesai'
                      ? 'text-rose-400'
                      : 'text-amber-400'
                }`}
              />
              <span>{debugStage}</span>
              {turnActive && debugStage !== 'Selesai' && (
                <span className="text-[10px] text-emerald-300">· TURN</span>
              )}
              {retryAttempt > 0 && !isConnected && (
                <span className="inline-flex items-center gap-0.5 text-[10px] text-amber-300">
                  <RefreshCw className="w-2.5 h-2.5 animate-spin" />
                  <span>#{retryAttempt}</span>
                </span>
              )}
            </div>
            {isConnected && (
              <div className="flex items-center gap-1.5">
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-950/90 border border-emerald-400/50 text-emerald-300 text-[10px] font-extrabold">
                  HD 720p - Video Lawan
                </span>
                {isRemoteRatioMatch916 && (
                  <button
                    type="button"
                    onClick={() => setPreferFullScreenRemote((v) => !v)}
                    className="px-2.5 py-0.5 rounded-full bg-slate-900/90 hover:bg-slate-800 border border-white/25 text-white text-[10px] font-bold"
                  >
                    {remoteObjectFit === 'cover' ? 'Pas Layar' : 'Full 9:16'}
                  </button>
                )}
              </div>
            )}
          </div>
        </div>

        {/* Local Self-Preview (PiP) */}
        <div
          style={{ width: '110px', height: '160px', borderRadius: '16px' }}
          className="absolute bottom-24 right-4 z-20 overflow-hidden border-2 border-white/40 bg-slate-800 shadow-2xl"
        >
          <video
            id="localVideo"
            ref={localVideoRef}
            autoPlay
            playsInline
            muted
            style={{ objectFit: 'cover' }}
            className={`w-full h-full object-cover ${
              isCamOff ? 'hidden' : 'block'
            }`}
          />
          {isCamOff && (
            <div className="w-full h-full flex flex-col items-center justify-center text-slate-400 text-[11px] gap-1">
              <VideoOff className="w-5 h-5" />
              <span>Kamera Mati</span>
            </div>
          )}
        </div>

        {/* Media Permission / Warning Banner */}
        {mediaError && (
          <div className="absolute bottom-24 left-4 right-36 sm:right-44 z-20 bg-amber-950/90 border border-amber-400/50 text-amber-100 rounded-xl px-3 py-2 text-xs font-semibold">
            {mediaError}
          </div>
        )}
      </div>

      {/* Bottom Control Bar: Matikan Mic, Matikan Kamera, Tutup Panggilan */}
      <div className="relative z-20 bg-slate-950 border-t border-white/10 px-4 py-4 pb-6 flex items-center justify-center gap-3 sm:gap-5">
        <button
          type="button"
          onClick={handleToggleMic}
          className={`min-h-[52px] px-4 py-2.5 rounded-2xl font-bold text-xs sm:text-sm flex items-center gap-2 transition-colors ${
            isMicMuted
              ? 'bg-amber-600 hover:bg-amber-700 text-white'
              : 'bg-slate-800 hover:bg-slate-700 text-white border border-white/15'
          }`}
        >
          {isMicMuted ? (
            <MicOff className="w-4 h-4 shrink-0" />
          ) : (
            <Mic className="w-4 h-4 shrink-0" />
          )}
          <span>{isMicMuted ? 'Nyalakan Mic' : 'Matikan Mic'}</span>
        </button>

        <button
          type="button"
          onClick={handleToggleCamera}
          className={`min-h-[52px] px-4 py-2.5 rounded-2xl font-bold text-xs sm:text-sm flex items-center gap-2 transition-colors ${
            isCamOff
              ? 'bg-amber-600 hover:bg-amber-700 text-white'
              : 'bg-slate-800 hover:bg-slate-700 text-white border border-white/15'
          }`}
        >
          {isCamOff ? (
            <VideoOff className="w-4 h-4 shrink-0" />
          ) : (
            <Video className="w-4 h-4 shrink-0" />
          )}
          <span>{isCamOff ? 'Nyalakan Kamera' : 'Matikan Kamera'}</span>
        </button>

        <button
          type="button"
          onClick={() => void handleHangup()}
          className="min-h-[52px] px-5 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs sm:text-sm flex items-center gap-2 shadow-lg transition-colors"
        >
          <PhoneOff className="w-4 h-4 shrink-0" />
          <span>Tutup Panggilan</span>
        </button>
      </div>
    </div>
  );
}
