import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Mic,
  MicOff,
  PhoneOff,
  User,
  Video,
  VideoOff,
  Wifi,
} from 'lucide-react';
import type { Order } from '../types/order';
import {
  acceptOrderVideoCallInFirestore,
  cancelOrderVideoCallInFirestore,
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
import {
  startRingtone,
  startVibration,
  stopRingtone,
  stopVibration,
} from '../features/video-call/services/vcMediaAlerts';
import { IncomingCallOverlay } from '../features/video-call/components/IncomingCallOverlay';
import { OutgoingCallScreen } from '../features/video-call/components/OutgoingCallScreen';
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

export type SingleVcCallState =
  | 'idle'
  | 'incoming'
  | 'calling'
  | 'ringing'
  | 'accepted'
  | 'rejected'
  | 'cancelled'
  | 'ended';

interface CallSessionMeta {
  orderId: string;
  orderCode: string;
  vcCallId: string;
  callerId: string;
  receiverId: string;
  callerName: string;
  receiverName: string;
  callerPhotoUrl: string;
  receiverPhotoUrl: string;
  driverUid: string;
  customerUid: string;
  driverName: string;
  customerName: string;
  driverPhotoUrl: string;
  customerPhotoUrl: string;
}

function formatCallDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function toMetaFromOrder(order: Order): CallSessionMeta {
  return {
    orderId: order.id,
    orderCode: order.orderCode || 'MJ-0000',
    vcCallId: order.vcCallId || '',
    callerId: order.callerId || '',
    receiverId: order.receiverId || '',
    callerName: order.callerName || order.customerName || 'Pemanggil',
    receiverName: order.receiverName || order.driverName || 'Penerima',
    callerPhotoUrl: order.callerPhotoUrl || '',
    receiverPhotoUrl: order.receiverPhotoUrl || '',
    driverUid: order.driverUid || order.driverId || '',
    customerUid: order.customerUid || '',
    driverName: order.driverName || 'Driver MUBA.JEK',
    customerName: order.customerName || 'Customer MUBA.JEK',
    driverPhotoUrl: order.driverPhotoUrl || '',
    customerPhotoUrl: order.customerPhotoUrl || '',
  };
}

function toMetaFromLiveSnapshot(snap: LiveOrderVcSnapshot): CallSessionMeta {
  return {
    orderId: snap.id,
    orderCode: snap.orderCode || 'MJ-0000',
    vcCallId: snap.vcCallId || '',
    callerId: snap.callerId || '',
    receiverId: snap.receiverId || '',
    callerName: snap.callerName || snap.customerName || 'Pemanggil',
    receiverName: snap.receiverName || snap.driverName || 'Penerima',
    callerPhotoUrl: snap.callerPhotoUrl || '',
    receiverPhotoUrl: snap.receiverPhotoUrl || '',
    driverUid: snap.driverUid || '',
    customerUid: snap.customerUid || '',
    driverName: snap.driverName || 'Driver MUBA.JEK',
    customerName: snap.customerName || 'Customer MUBA.JEK',
    driverPhotoUrl: snap.driverPhotoUrl || '',
    customerPhotoUrl: snap.customerPhotoUrl || '',
  };
}

export function OrderVideoCallModal({
  orders,
  localUid,
  localRole,
  localPhotoFallback,
  outgoingRequest,
  onClearOutgoingRequest,
}: OrderVideoCallModalProps) {
  // Single Source of Truth for call lifecycle state
  const [callState, setCallState] = useState<SingleVcCallState>('idle');
  const [callMeta, setCallMeta] = useState<CallSessionMeta | null>(null);
  const [callRole, setCallRole] = useState<'caller' | 'receiver' | null>(null);

  const [debugStage, setDebugStage] =
    useState<VcDebugStage>('Menunggu lawan...');
  const [turnActive, setTurnActive] = useState<boolean>(false);
  const [mediaError, setMediaError] = useState<string>('');
  const [noticeText, setNoticeText] = useState<string>('');
  const [toastNotice, setToastNotice] = useState<string>('');

  const [isMicMuted, setIsMicMuted] = useState<boolean>(false);
  const [isCamOff, setIsCamOff] = useState<boolean>(false);
  const [durationSec, setDurationSec] = useState<number>(0);
  const [isConnected, setIsConnected] = useState<boolean>(false);
  const [hasRemoteVideoStream, setHasRemoteVideoStream] =
    useState<boolean>(false);

  const [localStreamVersion, setLocalStreamVersion] = useState<number>(0);
  const [remoteStreamVersion, setRemoteStreamVersion] = useState<number>(0);

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteVideoRef = useRef<HTMLVideoElement | null>(null);
  const remoteAudioRef = useRef<HTMLAudioElement | null>(null);

  const pcRef = useRef<RTCPeerConnection | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const remoteStreamRef = useRef<MediaStream | null>(null);
  const remoteAudioStreamRef = useRef<MediaStream | null>(null);

  const callStateRef = useRef<SingleVcCallState>('idle');
  const callRoleRef = useRef<'caller' | 'receiver' | null>(null);
  const callMetaRef = useRef<CallSessionMeta | null>(null);
  const isConnectedRef = useRef<boolean>(false);
  const restartCountRef = useRef<number>(0);
  const hasRecoveredIceRef = useRef<boolean>(false);
  const markedConnectedFirestoreRef = useRef<boolean>(false);
  const handledOfferRestartRef = useRef<number>(-1);
  const handledAnswerRestartRef = useRef<number>(-1);
  const addedCandidateIdsRef = useRef<Set<string>>(new Set());
  const pendingIceCandidatesRef = useRef<RTCIceCandidateInit[]>([]);
  const latestVcSessionRef = useRef<{
    orderId: string;
    vcCallId: string;
    callerId: string;
    receiverId: string;
    offer?: { sdp: string; restartCount?: number };
    answer?: { sdp: string; restartCount?: number };
  } | null>(null);
  const dismissedCallIdsRef = useRef<Set<string>>(new Set());
  const lastHandledNonceRef = useRef<number>(0);
  const vcEndedHandledRef = useRef<boolean>(false);

  // Single-instance timer refs
  const iceRecoveryTimerRef = useRef<number | null>(null);
  const outgoingTimeoutTimerRef = useRef<number | null>(null);
  const closeDelayTimerRef = useRef<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  useEffect(() => {
    callStateRef.current = callState;
  }, [callState]);

  useEffect(() => {
    callRoleRef.current = callRole;
  }, [callRole]);

  useEffect(() => {
    callMetaRef.current = callMeta;
  }, [callMeta]);

  useEffect(() => {
    isConnectedRef.current = isConnected;
  }, [isConnected]);

  const clearAllTimers = useCallback(() => {
    if (iceRecoveryTimerRef.current !== null) {
      window.clearTimeout(iceRecoveryTimerRef.current);
      iceRecoveryTimerRef.current = null;
    }
    if (outgoingTimeoutTimerRef.current !== null) {
      window.clearTimeout(outgoingTimeoutTimerRef.current);
      outgoingTimeoutTimerRef.current = null;
    }
    if (closeDelayTimerRef.current !== null) {
      window.clearTimeout(closeDelayTimerRef.current);
      closeDelayTimerRef.current = null;
    }
  }, []);

  const showBriefToast = useCallback((msg: string) => {
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
      toastTimerRef.current = null;
    }
    setToastNotice(msg);
    toastTimerRef.current = window.setTimeout(() => {
      toastTimerRef.current = null;
      setToastNotice('');
    }, 3000);
  }, []);

  const closeActivePeerConnection = useCallback(() => {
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
  }, []);

  const cleanupMediaAndPeer = useCallback(() => {
    clearAllTimers();
    stopRingtone();
    stopVibration();
    closeActivePeerConnection();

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
    if (remoteAudioStreamRef.current) {
      remoteAudioStreamRef.current.getTracks().forEach((track) => {
        try {
          track.stop();
        } catch {
          // Ignore stop errors
        }
      });
      remoteAudioStreamRef.current = null;
    }
    if (localVideoRef.current) {
      localVideoRef.current.srcObject = null;
    }
    if (remoteVideoRef.current) {
      remoteVideoRef.current.srcObject = null;
    }
    if (remoteAudioRef.current) {
      remoteAudioRef.current.srcObject = null;
    }

    pendingIceCandidatesRef.current = [];
    latestVcSessionRef.current = null;
    addedCandidateIdsRef.current.clear();
    handledOfferRestartRef.current = -1;
    handledAnswerRestartRef.current = -1;
    restartCountRef.current = 0;
    hasRecoveredIceRef.current = false;
    markedConnectedFirestoreRef.current = false;
    isConnectedRef.current = false;
  }, [clearAllTimers, closeActivePeerConnection]);

  const resetCallToIdle = useCallback(() => {
    cleanupMediaAndPeer();
    setCallState('idle');
    setCallMeta(null);
    setCallRole(null);
    setIsConnected(false);
    setHasRemoteVideoStream(false);
    setDurationSec(0);
    setTurnActive(false);
    setIsMicMuted(false);
    setIsCamOff(false);
    setMediaError('');
    setNoticeText('');
    setDebugStage('Menunggu lawan...');
    vcEndedHandledRef.current = false;
    onClearOutgoingRequest();
  }, [cleanupMediaAndPeer, onClearOutgoingRequest]);

  // Attach local & remote MediaStreams reliably across screen transitions
  useEffect(() => {
    const videoEl = localVideoRef.current;
    const stream = localStreamRef.current;
    if (videoEl && stream) {
      if (videoEl.srcObject !== stream) {
        videoEl.srcObject = stream;
      }
      void videoEl.play().catch(() => {});
    }
  }, [localStreamVersion, callState, isCamOff]);

  useEffect(() => {
    const videoEl = remoteVideoRef.current;
    const videoStream = remoteStreamRef.current;
    if (videoEl && videoStream) {
      if (videoEl.srcObject !== videoStream) {
        videoEl.srcObject = videoStream;
      }
      void videoEl.play().catch(() => {});
    }
    const audioEl = remoteAudioRef.current;
    const audioStream = remoteAudioStreamRef.current;
    if (audioEl && audioStream) {
      if (audioEl.srcObject !== audioStream) {
        audioEl.srcObject = audioStream;
      }
      void audioEl.play().catch(() => {});
    }
  }, [remoteStreamVersion, callState, isConnected]);

  // Call duration timer (starts immediately once connected)
  useEffect(() => {
    if (!isConnected || callState !== 'accepted') return;
    const id = window.setInterval(() => {
      setDurationSec((prev) => prev + 1);
    }, 1000);
    return () => window.clearInterval(id);
  }, [isConnected, callState]);

  const acquireLocalMedia = useCallback(async (): Promise<MediaStream | null> => {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setMediaError(
        'Browser ini tidak mendukung akses kamera/mikrofon WebRTC. Gunakan Google Chrome terbaru.'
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
        stream.getTracks().forEach((track) => {
          track.enabled = true;
          if (track.kind === 'video') {
            try {
              track.contentHint = 'motion';
            } catch {
              // Ignore unsupported contentHint
            }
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
      'Izin Kamera & Mikrofon ditolak. Izinkan Kamera dan Mikrofon di Chrome.'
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
          // Ignore prior to negotiation
        }
      }
    },
    []
  );

  const ensureSendRecvTransceivers = useCallback(
    (pc: RTCPeerConnection, allowAddMissing: boolean) => {
      try {
        if (allowAddMissing) {
          const transceivers = pc.getTransceivers();
          const hasAudio = transceivers.some(
            (t) =>
              t.sender.track?.kind === 'audio' ||
              t.receiver.track?.kind === 'audio'
          );
          const hasVideo = transceivers.some(
            (t) =>
              t.sender.track?.kind === 'video' ||
              t.receiver.track?.kind === 'video'
          );
          if (!hasAudio) {
            pc.addTransceiver('audio', { direction: 'sendrecv' });
          }
          if (!hasVideo) {
            pc.addTransceiver('video', { direction: 'sendrecv' });
          }
        }
        pc.getTransceivers().forEach((transceiver) => {
          if (transceiver.direction !== 'sendrecv') {
            transceiver.direction = 'sendrecv';
          }
        });
      } catch {
        // Ignore unsupported transceiver updates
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

  const processVcSessionDoc = useCallback(
    async (session: {
      orderId: string;
      vcCallId: string;
      callerId: string;
      receiverId: string;
      offer?: { sdp: string; restartCount?: number };
      answer?: { sdp: string; restartCount?: number };
    }) => {
      const pc = pcRef.current;
      const activeRole = callRoleRef.current;
      if (!pc || !activeRole || vcEndedHandledRef.current) return;

      if (activeRole === 'receiver' && session.offer?.sdp) {
        const offerRestart = Number(session.offer.restartCount ?? 0);
        if (offerRestart > handledOfferRestartRef.current) {
          handledOfferRestartRef.current = offerRestart;
          restartCountRef.current = Math.max(
            restartCountRef.current,
            offerRestart
          );
          try {
            await pc.setRemoteDescription(
              new RTCSessionDescription({
                type: 'offer',
                sdp: session.offer.sdp,
              })
            );
            ensureSendRecvTransceivers(pc, false);
            await flushPendingCandidates(pc);
            const answer = await pc.createAnswer();
            await pc.setLocalDescription(answer);
            await writeVcAnswerToFirestore({
              orderId: session.orderId,
              vcCallId: session.vcCallId,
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

      if (activeRole === 'caller' && session.answer?.sdp) {
        const answerRestart = Number(session.answer.restartCount ?? 0);
        if (answerRestart > handledAnswerRestartRef.current) {
          handledAnswerRestartRef.current = answerRestart;
          try {
            await pc.setRemoteDescription(
              new RTCSessionDescription({
                type: 'answer',
                sdp: session.answer.sdp,
              })
            );
            ensureSendRecvTransceivers(pc, false);
            await flushPendingCandidates(pc);
          } catch {
            // Ignore transient SDP race
          }
        }
      }
    },
    [ensureSendRecvTransceivers, flushPendingCandidates]
  );

  const handleConnectionFailure = useCallback(() => {
    if (vcEndedHandledRef.current) return;
    vcEndedHandledRef.current = true;
    const orderId = callMetaRef.current?.orderId;
    if (callMetaRef.current?.vcCallId) {
      dismissedCallIdsRef.current.add(callMetaRef.current.vcCallId);
    }
    setDebugStage('Gagal tersambung, coba lagi');
    setNoticeText('Gagal tersambung, coba lagi');
    setIsConnected(false);
    cleanupMediaAndPeer();
    if (orderId) {
      void endOrderVideoCallInFirestore(orderId).catch(() => {});
    }
    closeDelayTimerRef.current = window.setTimeout(() => {
      resetCallToIdle();
    }, 2200);
  }, [cleanupMediaAndPeer, resetCallToIdle]);

  // Single 4s ICE recovery timer: ONLY allowed to run AFTER callState === 'accepted'
  const startPostAcceptIceGuard = useCallback(() => {
    if (iceRecoveryTimerRef.current !== null) {
      window.clearTimeout(iceRecoveryTimerRef.current);
      iceRecoveryTimerRef.current = null;
    }
    if (
      hasRecoveredIceRef.current ||
      isConnectedRef.current ||
      callStateRef.current !== 'accepted' ||
      vcEndedHandledRef.current
    ) {
      return;
    }

    iceRecoveryTimerRef.current = window.setTimeout(async () => {
      iceRecoveryTimerRef.current = null;
      const pc = pcRef.current;
      const meta = callMetaRef.current;
      if (
        !pc ||
        !meta ||
        !meta.vcCallId ||
        isConnectedRef.current ||
        hasRecoveredIceRef.current ||
        callStateRef.current !== 'accepted' ||
        vcEndedHandledRef.current
      ) {
        return;
      }

      hasRecoveredIceRef.current = true;
      const iceState = pc.iceConnectionState;
      if (iceState === 'connected' || iceState === 'completed') {
        return;
      }

      const nextRestart = restartCountRef.current + 1;
      restartCountRef.current = nextRestart;

      try {
        if (typeof pc.restartIce === 'function') {
          pc.restartIce();
        }
        if (callRoleRef.current === 'caller') {
          ensureSendRecvTransceivers(pc, true);
          const offer = await pc.createOffer({ iceRestart: true });
          await pc.setLocalDescription(offer);
          await writeVcOfferToFirestore({
            orderId: meta.orderId,
            vcCallId: meta.vcCallId,
            callerId: meta.callerId || localUid,
            receiverId: meta.receiverId,
            offer,
            restartCount: nextRestart,
          });
        }
      } catch {
        // Fallback if single ICE restart fails
      }
    }, 4000);
  }, [ensureSendRecvTransceivers, localUid]);

  const setupPeerConnection = useCallback(
    (params: {
      orderId: string;
      vcCallId: string;
      role: 'caller' | 'receiver';
      localStream: MediaStream | null;
    }): RTCPeerConnection => {
      // Strictly close any prior PeerConnection first (never 2 PCs at once)
      closeActivePeerConnection();

      const pc = createVcPeerConnection();
      pcRef.current = pc;

      remoteStreamRef.current = null;
      remoteAudioStreamRef.current = null;
      setHasRemoteVideoStream(false);
      setRemoteStreamVersion((v) => v + 1);

      if (params.localStream) {
        params.localStream.getTracks().forEach((track) => {
          track.enabled = true;
          const sender = pc.addTrack(track, params.localStream as MediaStream);
          if (track.kind === 'video') {
            void applyHdVideoSenderParameters(pc, sender);
          }
        });
      }

      if (params.role === 'caller') {
        ensureSendRecvTransceivers(pc, true);
      }

      pc.ontrack = (event) => {
        const stream =
          event.streams && event.streams[0]
            ? event.streams[0]
            : new MediaStream([event.track]);

        if (event.track.kind === 'video') {
          remoteStreamRef.current = stream;
          setHasRemoteVideoStream(true);
          setRemoteStreamVersion((v) => v + 1);
          if (remoteVideoRef.current) {
            remoteVideoRef.current.srcObject = stream;
            void remoteVideoRef.current.play().catch(() => {});
          }
        }

        if (event.track.kind === 'audio') {
          remoteAudioStreamRef.current = stream;
          setRemoteStreamVersion((v) => v + 1);
          if (remoteAudioRef.current) {
            remoteAudioRef.current.srcObject = stream;
            void remoteAudioRef.current.play().catch(() => {});
          }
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
          connState === 'connected' ||
          iceState === 'connected' ||
          iceState === 'completed'
        ) {
          // Stop all path search / recovery timers immediately once connected
          if (iceRecoveryTimerRef.current !== null) {
            window.clearTimeout(iceRecoveryTimerRef.current);
            iceRecoveryTimerRef.current = null;
          }
          isConnectedRef.current = true;
          setIsConnected(true);
          setDebugStage('Tersambung');
          void applyHdVideoSenderParameters(pc);
          if (!markedConnectedFirestoreRef.current) {
            markedConnectedFirestoreRef.current = true;
            void markOrderVideoCallConnectedInFirestore(params.orderId).catch(
              () => {}
            );
          }
          return;
        }

        if (iceState === 'failed' || connState === 'failed') {
          isConnectedRef.current = false;
          setIsConnected(false);
          if (!hasRecoveredIceRef.current && callStateRef.current === 'accepted') {
            startPostAcceptIceGuard();
          } else {
            handleConnectionFailure();
          }
          return;
        }

        if (
          (iceState === 'checking' || iceState === 'disconnected') &&
          callStateRef.current === 'accepted' &&
          !isConnectedRef.current
        ) {
          setDebugStage('Menyambungkan...');
        }
      };

      pc.oniceconnectionstatechange = handleConnChange;
      pc.onconnectionstatechange = handleConnChange;

      return pc;
    },
    [
      applyHdVideoSenderParameters,
      closeActivePeerConnection,
      ensureSendRecvTransceivers,
      handleConnectionFailure,
      localUid,
      startPostAcceptIceGuard,
    ]
  );

  // Extract primitive incoming call identifiers to prevent re-triggering on unrelated orders updates
  const incomingOrderMatch = useMemo(() => {
    if (!localUid) return null;
    return (
      orders.find(
        (o) =>
          o.vcStatus === 'memanggil' &&
          o.receiverId === localUid &&
          o.callerId !== localUid &&
          Boolean(o.vcCallId) &&
          !dismissedCallIdsRef.current.has(o.vcCallId || '')
      ) || null
    );
  }, [orders, localUid]);

  const incomingOrderId = incomingOrderMatch?.id || '';
  const incomingVcCallId = incomingOrderMatch?.vcCallId || '';

  // Single effect managing incoming detection -> startRingtone + startVibration ONCE
  useEffect(() => {
    if (callState === 'idle' && incomingOrderId && incomingVcCallId && incomingOrderMatch) {
      setCallMeta(toMetaFromOrder(incomingOrderMatch));
      setCallRole('receiver');
      setCallState('incoming');
      setDebugStage('Menunggu lawan...');
      startRingtone();
      startVibration();
      return;
    }

    // If caller cancelled while Driver was still ringing on incoming screen
    if (callState === 'incoming' && (!incomingOrderId || !incomingVcCallId)) {
      stopRingtone();
      stopVibration();
      setCallState('idle');
      setCallMeta(null);
      setCallRole(null);
      showBriefToast('Panggilan dibatalkan oleh pemanggil.');
    }
  }, [
    callState,
    incomingOrderId,
    incomingVcCallId,
    incomingOrderMatch,
    showBriefToast,
  ]);

  // =========================================================================
  // FUNGSI C (Trigger Outgoing Call - Customer / Caller)
  // =========================================================================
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
      setIsConnected(false);
      setHasRemoteVideoStream(false);
      setDurationSec(0);
      setTurnActive(false);
      setNoticeText('');
      setDebugStage('Menghubungi...');
      setCallRole('caller');
      callRoleRef.current = 'caller';
      setCallMeta(toMetaFromOrder(outgoingRequest.order));
      callStateRef.current = 'calling';
      setCallState('calling');

      const stream = await acquireLocalMedia();
      if (vcEndedHandledRef.current) {
        return;
      }

      try {
        const started = await startOrderVideoCallInFirestore({
          order: outgoingRequest.order,
          localUid,
          localRole,
          localPhotoFallback,
        });

        if (vcEndedHandledRef.current) {
          return;
        }

        const nextMeta: CallSessionMeta = {
          ...toMetaFromOrder(outgoingRequest.order),
          vcCallId: started.vcCallId,
          callerId: started.callerId,
          receiverId: started.receiverId,
          callerName: started.callerName,
          receiverName: started.receiverName,
          callerPhotoUrl: started.callerPhotoUrl,
          receiverPhotoUrl: started.receiverPhotoUrl,
        };
        callMetaRef.current = nextMeta;
        setCallMeta(nextMeta);
        callStateRef.current = 'ringing';
        setCallState('ringing');

        const pc = setupPeerConnection({
          orderId: outgoingRequest.order.id,
          vcCallId: started.vcCallId,
          role: 'caller',
          localStream: stream,
        });

        ensureSendRecvTransceivers(pc, true);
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

        // 30-second no-answer timeout for Outgoing Call
        outgoingTimeoutTimerRef.current = window.setTimeout(() => {
          outgoingTimeoutTimerRef.current = null;
          if (
            callStateRef.current !== 'calling' &&
            callStateRef.current !== 'ringing'
          ) {
            return;
          }
          vcEndedHandledRef.current = true;
          dismissedCallIdsRef.current.add(started.vcCallId);
          setNoticeText('Driver tidak menjawab');
          setDebugStage('Selesai');
          setCallState('ended');
          cleanupMediaAndPeer();
          void endOrderVideoCallInFirestore(outgoingRequest.order.id).catch(
            () => {}
          );
          closeDelayTimerRef.current = window.setTimeout(() => {
            resetCallToIdle();
          }, 2200);
        }, 30000);
      } catch {
        setNoticeText('Gagal memulai panggilan Video Call.');
        setDebugStage('Gagal tersambung, coba lagi');
        closeDelayTimerRef.current = window.setTimeout(() => {
          resetCallToIdle();
        }, 2200);
      }
    };

    void runOutgoing();
  }, [
    outgoingRequest,
    localUid,
    localRole,
    localPhotoFallback,
    acquireLocalMedia,
    cleanupMediaAndPeer,
    ensureSendRecvTransceivers,
    resetCallToIdle,
    setupPeerConnection,
  ]);

  // =========================================================================
  // FUNGSI A - handleAcceptCall (Tombol ANGKAT Hijau - HANYA 1)
  // =========================================================================
  const handleAcceptCall = useCallback(async () => {
    const meta = callMetaRef.current;
    if (!meta || !meta.orderId || !meta.vcCallId) return;

    stopRingtone();
    stopVibration();
    cleanupMediaAndPeer();
    vcEndedHandledRef.current = false;

    setIsConnected(false);
    setHasRemoteVideoStream(false);
    setDurationSec(0);
    setTurnActive(false);
    setNoticeText('');
    setDebugStage('Menyambungkan...');
    callRoleRef.current = 'receiver';
    setCallRole('receiver');
    callStateRef.current = 'accepted';
    setCallState('accepted');

    try {
      await acceptOrderVideoCallInFirestore(meta.orderId);
    } catch {
      // Continue signaling even if transient write fails
    }

    const stream = await acquireLocalMedia();
    if (vcEndedHandledRef.current || callStateRef.current !== 'accepted') {
      return;
    }

    setupPeerConnection({
      orderId: meta.orderId,
      vcCallId: meta.vcCallId,
      role: 'receiver',
      localStream: stream,
    });

    if (latestVcSessionRef.current) {
      void processVcSessionDoc(latestVcSessionRef.current);
    }

    void syncReceiverPhotoToOrderVc({
      orderId: meta.orderId,
      localUid,
      localRole,
      localPhotoFallback,
    }).catch(() => {});

    startPostAcceptIceGuard();
  }, [
    acquireLocalMedia,
    cleanupMediaAndPeer,
    localPhotoFallback,
    localRole,
    localUid,
    processVcSessionDoc,
    setupPeerConnection,
    startPostAcceptIceGuard,
  ]);

  // =========================================================================
  // FUNGSI B - handleRejectCall (Tombol TOLAK Merah - HANYA 1)
  // =========================================================================
  const handleRejectCall = useCallback(async () => {
    const meta = callMetaRef.current;
    stopRingtone();
    stopVibration();
    if (meta?.vcCallId) {
      dismissedCallIdsRef.current.add(meta.vcCallId);
    }
    vcEndedHandledRef.current = true;
    resetCallToIdle();

    if (meta?.orderId) {
      try {
        await rejectOrderVideoCallInFirestore(meta.orderId);
      } catch {
        // Ignore reject write error
      }
    }
  }, [resetCallToIdle]);

  // =========================================================================
  // FUNGSI C - handleCancelCall (Tombol BATALKAN Merah Customer - HANYA 1)
  // =========================================================================
  const handleCancelCall = useCallback(async () => {
    const meta = callMetaRef.current;
    stopRingtone();
    stopVibration();
    if (meta?.vcCallId) {
      dismissedCallIdsRef.current.add(meta.vcCallId);
    }
    vcEndedHandledRef.current = true;
    setDebugStage('Dibatalkan');
    resetCallToIdle();

    if (meta?.orderId) {
      try {
        await cancelOrderVideoCallInFirestore(meta.orderId);
      } catch {
        // Ignore cancel write error
      }
    }
  }, [resetCallToIdle]);

  // =========================================================================
  // FUNGSI D - handleHangup (Tombol TUTUP PANGGILAN saat VC Aktif - HANYA 1)
  // =========================================================================
  const handleHangup = useCallback(async () => {
    const meta = callMetaRef.current;
    stopRingtone();
    stopVibration();
    if (meta?.vcCallId) {
      dismissedCallIdsRef.current.add(meta.vcCallId);
    }
    vcEndedHandledRef.current = true;
    setDebugStage('Selesai');
    setIsConnected(false);
    cleanupMediaAndPeer();

    if (meta?.orderId) {
      try {
        await endOrderVideoCallInFirestore(meta.orderId);
      } catch {
        // Ignore hangup write error
      }
    }
    resetCallToIdle();
  }, [cleanupMediaAndPeer, resetCallToIdle]);

  // SINGLE Order status listener for the active call document (orders/{orderId})
  const activeOrderId =
    callState !== 'idle' && callState !== 'incoming'
      ? callMeta?.orderId || ''
      : '';
  const activeCallId =
    callState !== 'idle' && callState !== 'incoming'
      ? callMeta?.vcCallId || ''
      : '';

  useEffect(() => {
    if (!activeOrderId) return;

    const unsub = subscribeOrderForVideoCall(activeOrderId, (snap) => {
      if (!snap) return;

      setCallMeta((prev) => {
        const next = toMetaFromLiveSnapshot(snap);
        return prev ? { ...prev, ...next } : next;
      });

      if (
        (snap.vcStatus === 'accepted' || snap.vcStatus === 'tersambung') &&
        (callStateRef.current === 'calling' ||
          callStateRef.current === 'ringing')
      ) {
        if (outgoingTimeoutTimerRef.current !== null) {
          window.clearTimeout(outgoingTimeoutTimerRef.current);
          outgoingTimeoutTimerRef.current = null;
        }
        setCallState('accepted');
        setDebugStage(
          isConnectedRef.current ? 'Tersambung' : 'Menyambungkan...'
        );
        startPostAcceptIceGuard();
        return;
      }

      if (
        (snap.vcStatus === 'rejected' || snap.vcStatus === 'ditolak') &&
        !vcEndedHandledRef.current
      ) {
        vcEndedHandledRef.current = true;
        if (snap.vcCallId) {
          dismissedCallIdsRef.current.add(snap.vcCallId);
        }
        setDebugStage('Ditolak');
        setNoticeText('Driver menolak panggilan');
        setIsConnected(false);
        setCallState('rejected');
        cleanupMediaAndPeer();
        closeDelayTimerRef.current = window.setTimeout(() => {
          resetCallToIdle();
        }, 2200);
        return;
      }

      if (
        (snap.vcStatus === 'cancelled' ||
          snap.vcStatus === 'ended' ||
          snap.vcStatus === 'selesai') &&
        !vcEndedHandledRef.current
      ) {
        vcEndedHandledRef.current = true;
        if (snap.vcCallId) {
          dismissedCallIdsRef.current.add(snap.vcCallId);
        }
        const wasCancelled = snap.vcStatus === 'cancelled';
        setDebugStage(wasCancelled ? 'Dibatalkan' : 'Selesai');
        setNoticeText(
          wasCancelled
            ? 'Panggilan dibatalkan'
            : 'Panggilan berakhir'
        );
        setIsConnected(false);
        setCallState(wasCancelled ? 'cancelled' : 'ended');
        cleanupMediaAndPeer();
        closeDelayTimerRef.current = window.setTimeout(() => {
          resetCallToIdle();
        }, 1800);
      }
    });

    return () => unsub();
  }, [
    activeOrderId,
    cleanupMediaAndPeer,
    resetCallToIdle,
    startPostAcceptIceGuard,
  ]);

  // SINGLE Session & ICE Candidates listener for Offer / Answer / ICE
  useEffect(() => {
    if (!activeOrderId || !activeCallId || !callRole) return;

    const unsubSession = subscribeVcSession(
      activeOrderId,
      activeCallId,
      (session) => {
        if (!session || vcEndedHandledRef.current) return;
        latestVcSessionRef.current = session;
        void processVcSessionDoc(session);
      }
    );

    const unsubCandidates = subscribeVcCandidates(
      activeOrderId,
      activeCallId,
      async (candidates) => {
        if (vcEndedHandledRef.current) return;
        const pc = pcRef.current;

        for (const item of candidates) {
          if (!item || !item.id || item.fromUid === localUid) continue;
          if (addedCandidateIdsRef.current.has(item.id)) continue;
          addedCandidateIdsRef.current.add(item.id);

          if (item.candidate?.candidate?.includes('typ relay')) {
            setTurnActive(true);
          }

          if (!pc || !pc.remoteDescription) {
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
  }, [
    activeOrderId,
    activeCallId,
    callRole,
    localUid,
    processVcSessionDoc,
  ]);

  // Final cleanup on unmount
  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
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

  // Resolve full opponent identity (NEVER truncated)
  const opponentName = callMeta
    ? localRole === 'driver'
      ? callMeta.customerName ||
        (callMeta.callerId === callMeta.customerUid
          ? callMeta.callerName
          : callMeta.receiverName) ||
        'Customer MUBA.JEK'
      : callMeta.driverName ||
        (callMeta.callerId === callMeta.driverUid
          ? callMeta.callerName
          : callMeta.receiverName) ||
        'Driver MUBA.JEK'
    : 'Lawan Bicara';

  const opponentPhoto = callMeta
    ? localRole === 'driver'
      ? callMeta.customerPhotoUrl ||
        (callMeta.callerId === callMeta.customerUid
          ? callMeta.callerPhotoUrl
          : callMeta.receiverPhotoUrl) ||
        ''
      : callMeta.driverPhotoUrl ||
        (callMeta.callerId === callMeta.driverUid
          ? callMeta.callerPhotoUrl
          : callMeta.receiverPhotoUrl) ||
        ''
    : '';

  const orderCode = callMeta?.orderCode || 'MJ-0000';
  const opponentSubLabel =
    localRole === 'driver'
      ? `Customer · Order ${orderCode}`
      : `Driver · Order ${orderCode}`;

  // Brief non-blocking toast when call was cancelled before answer
  if (callState === 'idle') {
    if (!toastNotice || typeof document === 'undefined') return null;
    return createPortal(
      <div
        role="status"
        style={{ position: 'fixed', top: 16, right: 16, left: 16, zIndex: 9999 }}
        className="max-w-md mx-auto bg-white border-2 border-teal-500 text-slate-900 rounded-2xl px-4 py-3 shadow-xl text-sm font-bold text-center"
      >
        {toastNotice}
      </div>,
      document.body
    );
  }

  // 1. Incoming Call Overlay (Driver) — Fullscreen Portal, Bright, Non-scrollable
  if (callState === 'incoming' && callMeta) {
    return (
      <IncomingCallOverlay
        callerName={opponentName}
        callerPhotoUrl={opponentPhoto}
        orderCode={orderCode}
        onAccept={() => void handleAcceptCall()}
        onReject={() => void handleRejectCall()}
      />
    );
  }

  // 2. Outgoing Call Screen (Customer while calling / ringing / rejected / no-answer notice)
  if (
    callRole === 'caller' &&
    (callState === 'calling' ||
      callState === 'ringing' ||
      callState === 'rejected' ||
      callState === 'cancelled' ||
      callState === 'ended')
  ) {
    const isTerminal =
      callState === 'rejected' ||
      callState === 'cancelled' ||
      callState === 'ended';
    const outgoingStatus = isTerminal
      ? noticeText ||
        (callState === 'rejected'
          ? 'Driver menolak panggilan'
          : 'Panggilan berakhir')
      : callState === 'calling'
        ? 'Memanggil Driver...'
        : 'Menunggu Driver mengangkat...';

    return (
      <OutgoingCallScreen
        driverName={opponentName}
        driverPhotoUrl={opponentPhoto}
        orderCode={orderCode}
        statusText={outgoingStatus}
        isTerminalNotice={isTerminal}
        localVideoRef={localVideoRef}
        isCamOff={isCamOff}
        mediaError={mediaError}
        onCancel={() => void handleCancelCall()}
      />
    );
  }

  if (typeof document === 'undefined') return null;

  // 3. Fullscreen Active Video Call Screen (Portal to document.body, Bright Placeholder until video frames arrive)
  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Layar Video Call MUBA.JEK"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 9999,
        overflow: 'hidden',
        touchAction: 'none',
        background: hasRemoteVideoStream
          ? '#0f172a'
          : 'linear-gradient(165deg, #f0fdfa 0%, #e0f2fe 50%, #ffffff 100%)',
      }}
      className={`flex flex-col justify-between ${
        hasRemoteVideoStream ? 'text-white' : 'text-slate-900'
      }`}
    >
      {/* Remote Video + Audio Layer */}
      <div className="relative flex-1 w-full h-full flex items-center justify-center">
        <video
          id="remoteVideo"
          ref={remoteVideoRef}
          autoPlay
          playsInline
          style={{
            position: 'fixed',
            top: 0,
            left: 0,
            width: '100vw',
            height: '100dvh',
            objectFit: 'cover',
            backgroundColor: 'transparent',
            transform: 'scale(1)',
            zIndex: 1,
            opacity: hasRemoteVideoStream ? 1 : 0,
            pointerEvents: 'none',
          }}
        />
        <audio
          id="remoteAudio"
          ref={remoteAudioRef}
          autoPlay
          playsInline
          className="hidden"
        />

        {/* Bright Placeholder when remoteVideo has not delivered frames yet (NEVER pitch black) */}
        {!hasRemoteVideoStream && (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center px-6 text-center pointer-events-none">
            {isSafeImageSrc(opponentPhoto) ? (
              <img
                src={opponentPhoto}
                alt={opponentName}
                className="w-28 h-28 rounded-full object-cover border-4 border-teal-500 shadow-xl mb-4 bg-white"
              />
            ) : (
              <div className="w-28 h-28 rounded-full bg-teal-100 border-4 border-teal-500 flex items-center justify-center shadow-xl mb-4">
                <User className="w-14 h-14 text-teal-700" />
              </div>
            )}
            <p className="text-2xl font-black text-slate-900 leading-tight break-words whitespace-normal max-w-md">
              {opponentName}
            </p>
            <p className="text-xs sm:text-sm font-bold text-slate-600 mt-1">
              {opponentSubLabel}
            </p>
            <p className="mt-3 text-xs sm:text-sm font-extrabold text-teal-900 bg-white/95 px-4 py-1.5 rounded-full border border-teal-300 shadow-xs">
              {noticeText || debugStage}
            </p>
          </div>
        )}

        {/* Top Bar: Full Opponent Name (NO truncate) + Photo + Duration + Status */}
        <div
          className={`absolute top-0 inset-x-0 z-20 p-4 flex items-start justify-between gap-3 ${
            hasRemoteVideoStream
              ? 'bg-gradient-to-b from-slate-950/85 via-slate-950/45 to-transparent text-white'
              : 'bg-white/85 border-b border-slate-200/80 text-slate-900'
          }`}
        >
          <div className="flex items-center gap-3 min-w-0 flex-1">
            {isSafeImageSrc(opponentPhoto) ? (
              <img
                src={opponentPhoto}
                alt={opponentName}
                className="w-11 h-11 rounded-full object-cover border-2 border-teal-400 shrink-0"
              />
            ) : (
              <div className="w-11 h-11 rounded-full bg-teal-700 border-2 border-teal-300 flex items-center justify-center shrink-0">
                <User className="w-5 h-5 text-white" />
              </div>
            )}
            <div className="min-w-0 flex-1">
              <p className="text-sm sm:text-base font-extrabold leading-snug break-words whitespace-normal">
                {opponentName}
              </p>
              <p
                className={`text-[11px] font-semibold leading-tight break-words whitespace-normal ${
                  hasRemoteVideoStream ? 'text-slate-200' : 'text-slate-600'
                }`}
              >
                {opponentSubLabel}
              </p>
            </div>
          </div>

          <div className="flex flex-col items-end gap-1.5 shrink-0">
            <span
              className={`font-mono text-sm font-extrabold tabular-nums px-3 py-1 rounded-full border ${
                hasRemoteVideoStream
                  ? 'bg-slate-900/90 border-white/25 text-white'
                  : 'bg-white border-slate-300 text-slate-900'
              }`}
            >
              {formatCallDuration(durationSec)}
            </span>
            <div
              className={`inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] font-bold ${
                hasRemoteVideoStream
                  ? 'bg-slate-900/90 border-white/20 text-white'
                  : 'bg-white border-slate-300 text-slate-800'
              }`}
            >
              <Wifi
                className={`w-3 h-3 ${
                  debugStage === 'Tersambung'
                    ? 'text-emerald-500'
                    : debugStage === 'Ditolak' ||
                        debugStage === 'Dibatalkan' ||
                        debugStage === 'Selesai' ||
                        debugStage === 'Gagal tersambung, coba lagi'
                      ? 'text-rose-500'
                      : 'text-amber-500'
                }`}
              />
              <span>{debugStage}</span>
              {turnActive && debugStage !== 'Selesai' && (
                <span className="text-[10px] text-emerald-500 font-extrabold">
                  · TURN
                </span>
              )}
            </div>
          </div>
        </div>

        {/* Local Self-Preview (PiP) */}
        <div
          style={{ width: '110px', height: '160px', borderRadius: '16px' }}
          className="absolute bottom-24 right-4 z-20 overflow-hidden border-2 border-teal-400 bg-slate-100 shadow-2xl"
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
            <div className="w-full h-full flex flex-col items-center justify-center text-slate-600 text-[11px] font-semibold gap-1">
              <VideoOff className="w-5 h-5" />
              <span>Kamera Mati</span>
            </div>
          )}
        </div>

        {/* Media Permission / Warning Banner */}
        {mediaError && (
          <div className="absolute bottom-24 left-4 right-36 sm:right-44 z-20 bg-amber-50 border border-amber-300 text-amber-950 rounded-xl px-3 py-2 text-xs font-semibold shadow-md">
            {mediaError}
          </div>
        )}
      </div>

      {/* Bottom Control Bar: Matikan Mic, Matikan Kamera, Tutup Panggilan */}
      <div className="relative z-20 bg-slate-900/95 border-t border-white/15 px-4 py-4 pb-6 flex items-center justify-center gap-3 sm:gap-5 text-white">
        <button
          type="button"
          onClick={handleToggleMic}
          className={`min-h-[52px] px-4 py-2.5 rounded-2xl font-bold text-xs sm:text-sm flex items-center gap-2 transition-colors cursor-pointer ${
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
          className={`min-h-[52px] px-4 py-2.5 rounded-2xl font-bold text-xs sm:text-sm flex items-center gap-2 transition-colors cursor-pointer ${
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
          className="min-h-[52px] px-5 py-2.5 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-extrabold text-xs sm:text-sm flex items-center gap-2 shadow-lg transition-colors cursor-pointer"
        >
          <PhoneOff className="w-4 h-4 shrink-0" />
          <span>Tutup Panggilan</span>
        </button>
      </div>
    </div>,
    document.body
  );
}
