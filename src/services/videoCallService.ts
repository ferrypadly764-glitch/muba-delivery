import {
  collection,
  doc,
  getDoc,
  onSnapshot,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
} from 'firebase/firestore';
import { auth, db } from '../firebase';
import type { Order } from '../types/order';

export type VcRealtimeStatus =
  | 'memanggil'
  | 'accepted'
  | 'tersambung'
  | 'rejected'
  | 'ditolak'
  | 'cancelled'
  | 'ended'
  | 'selesai';

export type VcDebugStage =
  | 'Menunggu lawan...'
  | 'Menghubungi...'
  | 'Menyambungkan...'
  | 'Tersambung'
  | 'Ditolak'
  | 'Dibatalkan'
  | 'Gagal tersambung, coba lagi'
  | 'Selesai';

export interface VcSdpPayload {
  type: 'offer' | 'answer';
  sdp: string;
  restartCount?: number;
  updatedAtMs?: number;
}

export interface VcSessionDoc {
  vcCallId: string;
  orderId: string;
  callerId: string;
  receiverId: string;
  offer?: VcSdpPayload;
  answer?: VcSdpPayload;
  restartCount: number;
  createdAtMs?: number;
}

export interface VcCandidateDoc {
  id: string;
  fromUid: string;
  role: 'caller' | 'receiver';
  restartCount: number;
  createdAtMs: number;
  candidate: {
    candidate: string;
    sdpMid?: string | null;
    sdpMLineIndex?: number | null;
    usernameFragment?: string | null;
  };
}

export interface LiveOrderVcSnapshot {
  id: string;
  orderCode: string;
  status: string;
  customerUid: string;
  driverUid: string;
  customerName: string;
  driverName: string;
  driverPhone: string;
  customerPhotoUrl: string;
  driverPhotoUrl: string;
  vcStatus?: VcRealtimeStatus;
  vcStartedAt?: string;
  vcEndedAt?: string;
  vcCallId?: string;
  callerId?: string;
  receiverId?: string;
  callerName?: string;
  receiverName?: string;
  callerPhotoUrl?: string;
  receiverPhotoUrl?: string;
}

/**
 * STUN + Free Public TURN Relay Servers (OpenRelay / Metered)
 * Essential so Driver (WiFi) <-> Customer (Cellular NAT) connects reliably on Android Chrome.
 */
export const DEFAULT_WEBRTC_ICE_SERVERS: RTCIceServer[] = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.relay.metered.ca:80' },
  {
    urls: 'turn:openrelay.metered.ca:80',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: 'turn:openrelay.metered.ca:443',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: 'turn:openrelay.metered.ca:443?transport=tcp',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: 'turns:openrelay.metered.ca:443?transport=tcp',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
];

function sanitizeId(raw: string): string {
  const cleaned = String(raw || '').replace(/[^a-zA-Z0-9_\-]/g, '');
  return cleaned.slice(0, 128) || `vc_${Date.now()}`;
}

function sanitizePhotoUrl(raw: unknown): string {
  if (typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 300000) return '';
  if (
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('data:image/')
  ) {
    return trimmed;
  }
  return '';
}

function normalizeVcStatus(raw: unknown): VcRealtimeStatus | undefined {
  if (
    raw === 'memanggil' ||
    raw === 'accepted' ||
    raw === 'tersambung' ||
    raw === 'rejected' ||
    raw === 'ditolak' ||
    raw === 'cancelled' ||
    raw === 'ended' ||
    raw === 'selesai'
  ) {
    return raw;
  }
  return undefined;
}

export async function fetchOwnPhotoFromFirestore(
  uid: string,
  role: 'driver' | 'customer',
  fallbackPhoto?: string
): Promise<string> {
  const cleanUid = sanitizeId(uid);
  const directFallback = sanitizePhotoUrl(
    fallbackPhoto || auth.currentUser?.photoURL || ''
  );

  try {
    if (role === 'driver') {
      const drvSnap = await getDoc(doc(db, 'drivers', cleanUid));
      if (drvSnap.exists()) {
        const d = drvSnap.data() as Record<string, unknown>;
        const drvPhoto = sanitizePhotoUrl(d.selfiePhotoUrl || d.photoUrl);
        if (drvPhoto) return drvPhoto;
      }
    }
    const userSnap = await getDoc(doc(db, 'users', cleanUid));
    if (userSnap.exists()) {
      const u = userSnap.data() as Record<string, unknown>;
      const userPhoto = sanitizePhotoUrl(
        role === 'driver'
          ? u.selfiePhotoUrl || u.photoUrl
          : u.photoUrl || u.selfiePhotoUrl
      );
      if (userPhoto) return userPhoto;
    }
  } catch {
    // Fallback below
  }
  return directFallback;
}

export function subscribeOrderForVideoCall(
  orderIdRaw: string,
  onOrder: (snap: LiveOrderVcSnapshot | null) => void,
  onError?: (err: unknown) => void
): () => void {
  const orderId = sanitizeId(orderIdRaw);
  return onSnapshot(
    doc(db, 'orders', orderId),
    (docSnap) => {
      if (!docSnap.exists()) {
        onOrder(null);
        return;
      }
      const d = docSnap.data() as Record<string, unknown>;
      const driverUid = String(d.driverUid || d.driverId || '').trim();
      const customerUid = String(d.customerUid || d.customerId || '').trim();

      onOrder({
        id: String(d.id || docSnap.id),
        orderCode: String(d.orderCode || 'MJ-0000'),
        status: String(d.status || ''),
        customerUid,
        driverUid,
        customerName: String(d.customerName || 'Customer MUBA.JEK'),
        driverName: String(d.driverName || 'Driver MUBA.JEK'),
        driverPhone: String(d.driverPhone || ''),
        customerPhotoUrl: sanitizePhotoUrl(d.customerPhotoUrl),
        driverPhotoUrl: sanitizePhotoUrl(d.driverPhotoUrl),
        vcStatus: normalizeVcStatus(d.vcStatus),
        vcStartedAt:
          typeof d.vcStartedAt === 'string' && d.vcStartedAt
            ? d.vcStartedAt
            : undefined,
        vcEndedAt:
          typeof d.vcEndedAt === 'string' && d.vcEndedAt
            ? d.vcEndedAt
            : undefined,
        vcCallId:
          typeof d.vcCallId === 'string' && d.vcCallId ? d.vcCallId : undefined,
        callerId:
          typeof d.callerId === 'string' && d.callerId ? d.callerId : undefined,
        receiverId:
          typeof d.receiverId === 'string' && d.receiverId
            ? d.receiverId
            : undefined,
        callerName:
          typeof d.callerName === 'string' && d.callerName
            ? d.callerName
            : undefined,
        receiverName:
          typeof d.receiverName === 'string' && d.receiverName
            ? d.receiverName
            : undefined,
        callerPhotoUrl: sanitizePhotoUrl(d.callerPhotoUrl),
        receiverPhotoUrl: sanitizePhotoUrl(d.receiverPhotoUrl),
      });
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function startOrderVideoCallInFirestore(params: {
  order: Order;
  localUid: string;
  localRole: 'driver' | 'customer';
  localPhotoFallback?: string;
}): Promise<{
  vcCallId: string;
  callerId: string;
  receiverId: string;
  callerName: string;
  receiverName: string;
  callerPhotoUrl: string;
  receiverPhotoUrl: string;
}> {
  const orderId = sanitizeId(params.order.id);
  const orderRef = doc(db, 'orders', orderId);
  const freshSnap = await getDoc(orderRef);
  const raw = freshSnap.exists()
    ? (freshSnap.data() as Record<string, unknown>)
    : {};

  const driverUid = String(
    raw.driverUid || raw.driverId || params.order.driverUid || params.order.driverId || ''
  ).trim();
  const customerUid = String(
    raw.customerUid || raw.customerId || params.order.customerUid || ''
  ).trim();
  const driverName = String(
    raw.driverName || params.order.driverName || 'Driver MUBA.JEK'
  ).trim();
  const customerName = String(
    raw.customerName || params.order.customerName || 'Customer MUBA.JEK'
  ).trim();

  const localPhoto = await fetchOwnPhotoFromFirestore(
    params.localUid,
    params.localRole,
    params.localPhotoFallback
  );

  const existingDriverPhoto = sanitizePhotoUrl(
    raw.driverPhotoUrl || params.order.driverPhotoUrl
  );
  const existingCustomerPhoto = sanitizePhotoUrl(
    raw.customerPhotoUrl || params.order.customerPhotoUrl
  );

  const driverPhotoUrl =
    params.localRole === 'driver'
      ? localPhoto || existingDriverPhoto
      : existingDriverPhoto;
  const customerPhotoUrl =
    params.localRole === 'customer'
      ? localPhoto || existingCustomerPhoto
      : existingCustomerPhoto;

  const callerId = sanitizeId(
    params.localRole === 'driver'
      ? driverUid || params.localUid
      : customerUid || params.localUid
  );
  const receiverId = sanitizeId(
    params.localRole === 'driver' ? customerUid : driverUid
  );
  const callerName = params.localRole === 'driver' ? driverName : customerName;
  const receiverName = params.localRole === 'driver' ? customerName : driverName;
  const callerPhotoUrl =
    params.localRole === 'driver' ? driverPhotoUrl : customerPhotoUrl;
  const receiverPhotoUrl =
    params.localRole === 'driver' ? customerPhotoUrl : driverPhotoUrl;

  const vcCallId = `vc_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  const nowIso = new Date().toISOString();

  await updateDoc(orderRef, {
    vcStatus: 'memanggil',
    vcStartedAt: nowIso,
    vcEndedAt: '',
    vcCallId,
    callerId,
    receiverId,
    callerName,
    receiverName,
    callerPhotoUrl,
    receiverPhotoUrl,
    driverPhotoUrl,
    customerPhotoUrl,
    updatedAt: serverTimestamp(),
  });

  await setDoc(doc(db, 'orders', orderId, 'vcSessions', vcCallId), {
    vcCallId,
    orderId,
    callerId,
    receiverId,
    restartCount: 0,
    createdAtMs: Date.now(),
    updatedAt: serverTimestamp(),
  });

  return {
    vcCallId,
    callerId,
    receiverId,
    callerName,
    receiverName,
    callerPhotoUrl,
    receiverPhotoUrl,
  };
}

export async function syncReceiverPhotoToOrderVc(params: {
  orderId: string;
  localUid: string;
  localRole: 'driver' | 'customer';
  localPhotoFallback?: string;
}): Promise<void> {
  const orderId = sanitizeId(params.orderId);
  const photo = await fetchOwnPhotoFromFirestore(
    params.localUid,
    params.localRole,
    params.localPhotoFallback
  );
  if (!photo) return;
  await updateDoc(doc(db, 'orders', orderId), {
    receiverPhotoUrl: photo,
    ...(params.localRole === 'driver'
      ? { driverPhotoUrl: photo }
      : { customerPhotoUrl: photo }),
    updatedAt: serverTimestamp(),
  });
}

export async function writeVcOfferToFirestore(params: {
  orderId: string;
  vcCallId: string;
  callerId: string;
  receiverId: string;
  offer: RTCSessionDescriptionInit;
  restartCount: number;
}): Promise<void> {
  const orderId = sanitizeId(params.orderId);
  const vcCallId = sanitizeId(params.vcCallId);
  await setDoc(
    doc(db, 'orders', orderId, 'vcSessions', vcCallId),
    {
      vcCallId,
      orderId,
      callerId: sanitizeId(params.callerId),
      receiverId: sanitizeId(params.receiverId),
      restartCount: params.restartCount,
      offer: {
        type: 'offer',
        sdp: String(params.offer.sdp || ''),
        restartCount: params.restartCount,
        updatedAtMs: Date.now(),
      },
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function writeVcAnswerToFirestore(params: {
  orderId: string;
  vcCallId: string;
  callerId: string;
  receiverId: string;
  answer: RTCSessionDescriptionInit;
  restartCount: number;
}): Promise<void> {
  const orderId = sanitizeId(params.orderId);
  const vcCallId = sanitizeId(params.vcCallId);
  await setDoc(
    doc(db, 'orders', orderId, 'vcSessions', vcCallId),
    {
      vcCallId,
      orderId,
      callerId: sanitizeId(params.callerId),
      receiverId: sanitizeId(params.receiverId),
      restartCount: params.restartCount,
      answer: {
        type: 'answer',
        sdp: String(params.answer.sdp || ''),
        restartCount: params.restartCount,
        updatedAtMs: Date.now(),
      },
      updatedAt: serverTimestamp(),
    },
    { merge: true }
  );
}

export async function writeVcIceCandidateToFirestore(params: {
  orderId: string;
  vcCallId: string;
  fromUid: string;
  role: 'caller' | 'receiver';
  candidate: RTCIceCandidate;
  restartCount: number;
}): Promise<void> {
  const orderId = sanitizeId(params.orderId);
  const vcCallId = sanitizeId(params.vcCallId);
  const candId = `ice_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  const candJson = params.candidate.toJSON();
  await setDoc(
    doc(db, 'orders', orderId, 'vcSessions', vcCallId, 'candidates', candId),
    {
      id: candId,
      fromUid: sanitizeId(params.fromUid),
      role: params.role,
      restartCount: params.restartCount,
      createdAtMs: Date.now(),
      candidate: {
        candidate: String(candJson.candidate || ''),
        sdpMid: candJson.sdpMid ?? null,
        sdpMLineIndex:
          typeof candJson.sdpMLineIndex === 'number'
            ? candJson.sdpMLineIndex
            : null,
        ...(candJson.usernameFragment
          ? { usernameFragment: String(candJson.usernameFragment) }
          : {}),
      },
    }
  );
}

export function subscribeVcSession(
  orderIdRaw: string,
  vcCallIdRaw: string,
  onSession: (session: VcSessionDoc | null) => void,
  onError?: (err: unknown) => void
): () => void {
  const orderId = sanitizeId(orderIdRaw);
  const vcCallId = sanitizeId(vcCallIdRaw);
  return onSnapshot(
    doc(db, 'orders', orderId, 'vcSessions', vcCallId),
    (snap) => {
      if (!snap.exists()) {
        onSession(null);
        return;
      }
      onSession(snap.data() as VcSessionDoc);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export function subscribeVcCandidates(
  orderIdRaw: string,
  vcCallIdRaw: string,
  onCandidates: (candidates: VcCandidateDoc[]) => void,
  onError?: (err: unknown) => void
): () => void {
  const orderId = sanitizeId(orderIdRaw);
  const vcCallId = sanitizeId(vcCallIdRaw);
  const q = query(
    collection(db, 'orders', orderId, 'vcSessions', vcCallId, 'candidates')
  );
  return onSnapshot(
    q,
    (snap) => {
      const list = snap.docs
        .map((d) => d.data() as VcCandidateDoc)
        .sort((a, b) => (a.createdAtMs || 0) - (b.createdAtMs || 0));
      onCandidates(list);
    },
    (err) => {
      onError?.(err);
    }
  );
}

export async function acceptOrderVideoCallInFirestore(
  orderIdRaw: string
): Promise<void> {
  const orderId = sanitizeId(orderIdRaw);
  await updateDoc(doc(db, 'orders', orderId), {
    vcStatus: 'accepted',
    updatedAt: serverTimestamp(),
  });
}

export async function markOrderVideoCallConnectedInFirestore(
  orderIdRaw: string
): Promise<void> {
  const orderId = sanitizeId(orderIdRaw);
  await updateDoc(doc(db, 'orders', orderId), {
    vcStatus: 'tersambung',
    updatedAt: serverTimestamp(),
  });
}

export async function rejectOrderVideoCallInFirestore(
  orderIdRaw: string
): Promise<void> {
  const orderId = sanitizeId(orderIdRaw);
  await updateDoc(doc(db, 'orders', orderId), {
    vcStatus: 'rejected',
    vcEndedAt: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  });
}

export async function cancelOrderVideoCallInFirestore(
  orderIdRaw: string
): Promise<void> {
  const orderId = sanitizeId(orderIdRaw);
  await updateDoc(doc(db, 'orders', orderId), {
    vcStatus: 'cancelled',
    vcEndedAt: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  });
}

export async function endOrderVideoCallInFirestore(
  orderIdRaw: string
): Promise<void> {
  const orderId = sanitizeId(orderIdRaw);
  await updateDoc(doc(db, 'orders', orderId), {
    vcStatus: 'ended',
    vcEndedAt: new Date().toISOString(),
    updatedAt: serverTimestamp(),
  });
}

export function createVcPeerConnection(): RTCPeerConnection {
  return new RTCPeerConnection({
    iceServers: DEFAULT_WEBRTC_ICE_SERVERS,
    iceTransportPolicy: 'all',
    iceCandidatePoolSize: 10,
    bundlePolicy: 'max-bundle',
    rtcpMuxPolicy: 'require',
  });
}
