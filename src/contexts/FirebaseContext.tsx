import {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { FirebaseError } from 'firebase/app';
import {
  createUserWithEmailAndPassword,
  EmailAuthProvider,
  GoogleAuthProvider,
  linkWithCredential,
  linkWithPopup,
  OAuthCredential,
  onAuthStateChanged,
  sendEmailVerification,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
  updateProfile,
  User,
} from 'firebase/auth';
import {
  doc,
  getDoc,
  onSnapshot,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import {
  auth,
  db,
  googleProvider,
  handleFirestoreError,
  isFirebaseAdminUser,
  OperationType,
} from '../firebase';
import { upgradeCustomerToDriverInFirestore } from '../services/firestoreSync';
import { RegisteredUserRecord, RegisterUserPayload } from '../types/order';

export type FirebaseUserRole = 'customer' | 'driver';

export interface AuthActionResult {
  ok: boolean;
  error?: string;
  role?: FirebaseUserRole;
  emailVerified?: boolean;
  verificationSent?: boolean;
  message?: string;
}

interface FirebaseContextValue {
  user: User | null;
  emailVerified: boolean;
  authReady: boolean;
  userRole: FirebaseUserRole;
  userProfile: RegisteredUserRecord | null;
  isCloudAdmin: boolean;
  isBlockedDriverAccount: boolean;
  authBusy: boolean;
  authError: string;
  signInWithGoogle: (preferredRole?: FirebaseUserRole) => Promise<User | null>;
  registerWithEmailAndPassword: (
    payload: RegisterUserPayload
  ) => Promise<AuthActionResult>;
  loginWithEmailAndPassword: (
    email: string,
    password: string
  ) => Promise<AuthActionResult>;
  resendVerificationEmail: () => Promise<{ ok: boolean; message: string }>;
  refreshVerificationStatus: () => Promise<{
    emailVerified: boolean;
    user: User | null;
  }>;
  upgradeToDriver: () => Promise<AuthActionResult>;
  signOutGoogle: () => Promise<void>;
  triggerBlockedSignOut: (reason?: string) => Promise<void>;
  updateUserRole: (role: FirebaseUserRole) => Promise<void>;
  clearAuthError: () => void;
}

const FirebaseContext = createContext<FirebaseContextValue | null>(null);

function sanitizeId(id: string): string {
  return id.replace(/[^a-zA-Z0-9_\-]/g, '').slice(0, 128);
}

function mapFirebaseAuthError(error: unknown, mode: 'login' | 'register'): string {
  const code =
    typeof error === 'object' && error !== null && 'code' in error
      ? String((error as { code?: unknown }).code || '')
      : '';
  const msg = error instanceof Error ? error.message : String(error || '');

  if (code === 'auth/operation-not-allowed' || msg.includes('operation-not-allowed')) {
    return 'Login/Daftar Email & Password belum diaktifkan di Firebase Console. Buka Firebase Console -> Authentication -> Sign-in method -> Aktifkan Email/Password.';
  }
  if (code === 'auth/email-already-in-use' || msg.includes('email-already-in-use')) {
    return 'email ini sudah terdaftar, silahkan klik Login.';
  }
  if (code === 'auth/invalid-email' || msg.includes('invalid-email')) {
    return 'Format alamat email tidak valid. Periksa kembali email aktif Anda.';
  }
  if (code === 'auth/weak-password' || msg.includes('weak-password')) {
    return 'Password terlalu lemah. Gunakan minimal 6 karakter password.';
  }
  if (
    code === 'auth/invalid-credential' ||
    code === 'auth/wrong-password' ||
    code === 'auth/user-not-found' ||
    msg.includes('invalid-credential') ||
    msg.includes('wrong-password') ||
    msg.includes('user-not-found')
  ) {
    return 'Email atau password salah. Pastikan Email dan Password yang dimasukkan sudah benar.';
  }
  if (code === 'auth/too-many-requests' || msg.includes('too-many-requests')) {
    return 'Terlalu banyak percobaan login. Tunggu sebentar lalu coba lagi.';
  }
  if (code === 'auth/network-request-failed' || msg.includes('network-request-failed')) {
    return 'Koneksi internet bermasalah. Periksa jaringan HP Anda lalu coba lagi.';
  }
  if (code === 'permission-denied' || msg.includes('Missing or insufficient permissions')) {
    return 'Gagal menyimpan data ke Firestore (izin ditolak). Pastikan semua kolom valid dan coba lagi.';
  }
  const detail = code || (msg ? msg.slice(0, 120) : '');
  return mode === 'register'
    ? `Gagal mendaftar akun ke Firebase${detail ? ` (${detail})` : ''}. Periksa kembali data Anda lalu coba lagi.`
    : `Gagal login ke Firebase${detail ? ` (${detail})` : ''}. Periksa Email dan Password Anda.`;
}

function parseUserProfileSnapshot(
  uid: string,
  data: Record<string, unknown>,
  fallbackEmail?: string | null
): RegisteredUserRecord {
  const role: FirebaseUserRole = data.role === 'driver' ? 'driver' : 'customer';
  const isBlocked =
    data.isBlocked === true || data.accountStatus === 'blocked_permanent';
  const registeredAt =
    typeof data.registeredAt === 'string' && data.registeredAt
      ? data.registeredAt
      : new Date().toISOString();

  return {
    uid,
    fullName: String(data.fullName || data.displayName || 'Pengguna MUBA.JEK'),
    displayName: String(data.displayName || data.fullName || 'Pengguna MUBA.JEK'),
    birthPlaceDate: String(data.birthPlaceDate || ''),
    phone: String(data.phone || ''),
    email: String(data.email || fallbackEmail || ''),
    plateNumber: String(data.plateNumber || ''),
    motorName: String(data.motorName || ''),
    motorColor: String(data.motorColor || ''),
    selfiePhotoUrl:
      typeof data.selfiePhotoUrl === 'string' ? data.selfiePhotoUrl : '',
    photoUrl: typeof data.photoUrl === 'string' ? data.photoUrl : '',
    vehiclePhotoUrl:
      typeof data.vehiclePhotoUrl === 'string' ? data.vehiclePhotoUrl : '',
    address: typeof data.address === 'string' ? data.address : '',
    role,
    statusUser: data.statusUser === 'driver' ? 'driver' : role,
    accountStatus: isBlocked ? 'blocked_permanent' : 'active',
    isBlocked,
    registeredAt,
  };
}

export function FirebaseProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [emailVerified, setEmailVerified] = useState(false);
  const [authReady, setAuthReady] = useState(false);
  const [userRole, setUserRole] = useState<FirebaseUserRole>('customer');
  const [userProfile, setUserProfile] = useState<RegisteredUserRecord | null>(
    null
  );
  const [isCloudAdmin, setIsCloudAdmin] = useState(false);
  const [isBlockedDriverAccount, setIsBlockedDriverAccount] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const inFlightSyncRef = useRef<
    Map<string, Promise<{ allowed: boolean; role: FirebaseUserRole }>>
  >(new Map());
  const pendingPreferredRoleRef = useRef<FirebaseUserRole | undefined>(
    undefined
  );
  const registrationInProgressRef = useRef<Map<string, Promise<void>>>(new Map());
  const pendingGlobalRegistrationRef = useRef<Promise<void> | null>(null);
  const pendingGoogleCredRef = useRef<OAuthCredential | null>(null);

  const clearAuthError = useCallback(() => {
    setAuthError('');
    setIsBlockedDriverAccount(false);
  }, []);

  const BLOCKED_DRIVER_LOGIN_ERROR =
    'Akun driver Anda telah DIBLOKIR PERMANEN oleh Admin MUBA.JEK. Anda tidak dapat login dan tidak dapat menerima orderan lagi selamanya.';

  const syncUserDocument = useCallback(
    async (
      firebaseUser: User,
      preferredRole?: FirebaseUserRole
    ): Promise<{ allowed: boolean; role: FirebaseUserRole }> => {
      const uid = sanitizeId(firebaseUser.uid);
      if (!uid) return { allowed: false, role: 'customer' };

      // Wait if email/password registration write is currently committing
      if (pendingGlobalRegistrationRef.current) {
        await pendingGlobalRegistrationRef.current.catch(() => {});
      }
      const regWait = registrationInProgressRef.current.get(uid);
      if (regWait) {
        await regWait.catch(() => {});
      }

      if (!auth.currentUser || sanitizeId(auth.currentUser.uid) !== uid) {
        return { allowed: false, role: 'customer' };
      }

      const existingPromise = inFlightSyncRef.current.get(uid);
      if (existingPromise) {
        return existingPromise;
      }

      const task = (async (): Promise<{
        allowed: boolean;
        role: FirebaseUserRole;
      }> => {
        const effectivePreferredRole =
          preferredRole ?? pendingPreferredRoleRef.current;
        pendingPreferredRoleRef.current = undefined;

        const userPath = `users/${uid}`;
        const userRef = doc(db, 'users', uid);
        const driverRef = doc(db, 'drivers', uid);
        let resolvedRole: FirebaseUserRole = 'customer';

        try {
          const [snap, driverSnap] = await Promise.all([
            getDoc(userRef),
            getDoc(driverRef).catch(() => null),
          ]);

          const userData = snap.exists()
            ? (snap.data() as Record<string, unknown>)
            : null;
          const driverData =
            driverSnap && driverSnap.exists()
              ? (driverSnap.data() as {
                  isBlocked?: boolean;
                  accountStatus?: string;
                })
              : null;

          const blockedByAdmin =
            !isFirebaseAdminUser(firebaseUser) &&
            (userData?.isBlocked === true ||
              userData?.accountStatus === 'blocked_permanent' ||
              driverData?.isBlocked === true ||
              driverData?.accountStatus === 'blocked_permanent');

          if (blockedByAdmin) {
            setIsBlockedDriverAccount(true);
            setAuthError(BLOCKED_DRIVER_LOGIN_ERROR);
            setIsCloudAdmin(false);
            setUserProfile(null);
            setUser(null);
            await signOut(auth).catch(() => {});
            return { allowed: false, role: 'customer' };
          }

          setIsBlockedDriverAccount(false);

          const safeName = (
            firebaseUser.displayName ||
            firebaseUser.email?.split('@')[0] ||
            'Pengguna MUBA.JEK'
          )
            .trim()
            .slice(0, 120);
          const safeEmail = (firebaseUser.email || '').trim().slice(0, 200);

          if (!snap.exists()) {
            const nextRole: FirebaseUserRole =
              effectivePreferredRole || 'customer';
            const nowIso = new Date().toISOString().slice(0, 40);
            await setDoc(userRef, {
              uid,
              fullName: safeName,
              displayName: safeName,
              email: safeEmail,
              role: nextRole,
              statusUser: nextRole,
              accountStatus: 'active',
              isBlocked: false,
              registeredAt: nowIso,
              createdAt: serverTimestamp(),
              updatedAt: serverTimestamp(),
            });
            resolvedRole = nextRole;
            setUserRole(nextRole);
            setUserProfile({
              uid,
              fullName: safeName,
              displayName: safeName,
              birthPlaceDate: '',
              phone: '',
              email: safeEmail,
              plateNumber: '',
              motorName: '',
              motorColor: '',
              selfiePhotoUrl: '',
              role: nextRole,
              statusUser: nextRole,
              accountStatus: 'active',
              isBlocked: false,
              registeredAt: nowIso,
            });
          } else if (userData) {
            const parsed = parseUserProfileSnapshot(
              uid,
              userData,
              firebaseUser.email
            );
            resolvedRole = parsed.role;
            setUserRole(parsed.role);
            setUserProfile(parsed);
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, userPath);
        }

        const privatePath = `users/${uid}/private/info`;
        const privateRef = doc(db, 'users', uid, 'private', 'info');
        try {
          const privSnap = await getDoc(privateRef);
          const safeEmail = (firebaseUser.email || 'user@mubajek.local')
            .trim()
            .slice(0, 200);
          if (!privSnap.exists()) {
            await setDoc(privateRef, {
              uid,
              email: safeEmail,
              phone: '',
              savedAddress: '',
              updatedAt: serverTimestamp(),
            });
          }
        } catch (error) {
          handleFirestoreError(error, OperationType.WRITE, privatePath);
        }

        // Check or bootstrap Admin registry strictly for verified owner email
        if (isFirebaseAdminUser(firebaseUser)) {
          const adminPath = `admins/${uid}`;
          try {
            const adminRef = doc(db, 'admins', uid);
            const adminSnap = await getDoc(adminRef);
            if (!adminSnap.exists()) {
              await setDoc(adminRef, {
                uid,
                email: (firebaseUser.email || '')
                  .trim()
                  .toLowerCase()
                  .slice(0, 200),
                role: 'admin',
                createdAt: serverTimestamp(),
              });
            }
            setIsCloudAdmin(true);
          } catch (error) {
            handleFirestoreError(error, OperationType.WRITE, adminPath);
          }
        } else {
          setIsCloudAdmin(false);
        }
        return { allowed: true, role: resolvedRole };
      })().finally(() => {
        inFlightSyncRef.current.delete(uid);
      });

      inFlightSyncRef.current.set(uid, task);
      return task;
    },
    []
  );

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      if (nextUser) {
        setEmailVerified(Boolean(nextUser.emailVerified));
        setIsCloudAdmin(isFirebaseAdminUser(nextUser));
        try {
          const result = await syncUserDocument(nextUser);
          if (
            result.allowed &&
            auth.currentUser &&
            auth.currentUser.uid === nextUser.uid
          ) {
            setUser(nextUser);
            setEmailVerified(Boolean(auth.currentUser.emailVerified));
          }
        } catch (err) {
          console.error('Firebase profile sync failed:', err);
          if (auth.currentUser && auth.currentUser.uid === nextUser.uid) {
            setUser(nextUser);
            setEmailVerified(Boolean(auth.currentUser.emailVerified));
          }
        }
      } else {
        setUser(null);
        setEmailVerified(false);
        setUserProfile(null);
        setIsCloudAdmin(false);
        setUserRole('customer');
      }
      setAuthReady(true);
    });
    return () => unsub();
  }, [syncUserDocument]);

  // Keep user's own /users/{uid} document synced realtime while logged in
  useEffect(() => {
    if (!authReady || !user) return;
    const uid = sanitizeId(user.uid);
    if (!uid) return;

    const unsub = onSnapshot(
      doc(db, 'users', uid),
      (snap) => {
        if (!snap.exists()) return;
        const parsed = parseUserProfileSnapshot(
          uid,
          snap.data() as Record<string, unknown>,
          user.email
        );
        if (
          !isFirebaseAdminUser(user) &&
          (parsed.isBlocked || parsed.accountStatus === 'blocked_permanent')
        ) {
          setIsBlockedDriverAccount(true);
          setAuthError(BLOCKED_DRIVER_LOGIN_ERROR);
          setUserProfile(null);
          setUser(null);
          void signOut(auth).catch(() => {});
          return;
        }
        setUserRole(parsed.role);
        setUserProfile(parsed);
      },
      () => {
        // Non-fatal listener fallback
      }
    );

    return () => unsub();
  }, [authReady, user]);

  const signInWithGoogle = useCallback(
    async (preferredRole?: FirebaseUserRole): Promise<User | null> => {
      setAuthError('');
      setIsBlockedDriverAccount(false);
      setAuthBusy(true);
      pendingPreferredRoleRef.current = preferredRole;
      try {
        let signedUser: User | null = null;
        const current = auth.currentUser;
        const alreadyHasGoogle = Boolean(
          current?.providerData?.some((p) => p.providerId === 'google.com')
        );

        if (current && !current.isAnonymous && !alreadyHasGoogle) {
          try {
            const linked = await linkWithPopup(current, googleProvider);
            signedUser = linked.user;
          } catch (linkErr) {
            const linkCode =
              typeof linkErr === 'object' && linkErr !== null && 'code' in linkErr
                ? String((linkErr as { code?: unknown }).code || '')
                : '';
            if (linkCode === 'auth/provider-already-linked') {
              signedUser = current;
            } else if (
              linkCode === 'auth/credential-already-in-use' ||
              linkCode === 'auth/email-already-in-use'
            ) {
              const cred = await signInWithPopup(auth, googleProvider);
              signedUser = cred.user;
            } else {
              throw linkErr;
            }
          }
        } else {
          const cred = await signInWithPopup(auth, googleProvider);
          signedUser = cred.user;
        }

        if (signedUser) {
          pendingGoogleCredRef.current = null;
          const res = await syncUserDocument(signedUser, preferredRole);
          if (!res.allowed) {
            return null;
          }
          setUser(signedUser);
          setEmailVerified(Boolean(signedUser.emailVerified));
          return signedUser;
        }
        return null;
      } catch (error) {
        const code =
          typeof error === 'object' && error !== null && 'code' in error
            ? String((error as { code?: unknown }).code || '')
            : '';
        if (code === 'auth/account-exists-with-different-credential') {
          pendingGoogleCredRef.current =
            error instanceof FirebaseError
              ? GoogleAuthProvider.credentialFromError(error) || null
              : null;
          setAuthError(
            'Email ini sudah terdaftar dengan Email & Password. Login dengan Email & Password terlebih dulu agar akun Google tertaut dengan UID yang sama.'
          );
          return null;
        }
        const msg =
          error instanceof Error ? error.message : 'Gagal masuk dengan Google.';
        if (!msg.includes('popup-closed-by-user')) {
          setAuthError('Login Google gagal atau dibatalkan. Silakan coba lagi.');
        }
        return null;
      } finally {
        setAuthBusy(false);
      }
    },
    [syncUserDocument]
  );

  const registerWithEmailAndPassword = useCallback(
    async (payload: RegisterUserPayload): Promise<AuthActionResult> => {
      setAuthError('');
      setIsBlockedDriverAccount(false);
      setAuthBusy(true);

      const cleanName = payload.fullName.trim().slice(0, 120);
      const cleanBirth = payload.birthPlaceDate.trim().slice(0, 160);
      const cleanPhone = payload.phone.trim().slice(0, 32);
      const cleanEmail = payload.email.trim().toLowerCase().slice(0, 200);
      const cleanPlate = payload.plateNumber.trim().toUpperCase().slice(0, 32);
      const cleanMotor = payload.motorName.trim().slice(0, 80);
      const cleanColor = payload.motorColor.trim().slice(0, 60);
      const cleanSelfie = payload.selfiePhotoUrl.trim().slice(0, 1000);
      const cleanVehiclePhoto = (payload.vehiclePhotoUrl || '').trim().slice(0, 1000);

      let releaseGlobalReg: () => void = () => {};
      const globalRegLock = new Promise<void>((resolve) => {
        releaseGlobalReg = resolve;
      });
      pendingGlobalRegistrationRef.current = globalRegLock;
      pendingPreferredRoleRef.current = 'driver';

      let createdNewAuthUser = false;

      try {
        let createdUser: User;
        const current = auth.currentUser;
        const currentEmail = (current?.email || '').trim().toLowerCase();

        if (current && !current.isAnonymous && currentEmail === cleanEmail) {
          const hasPasswordProvider = current.providerData?.some(
            (p) => p.providerId === 'password'
          );
          if (!hasPasswordProvider) {
            await linkWithCredential(
              current,
              EmailAuthProvider.credential(cleanEmail, payload.password)
            );
          }
          createdUser = current;
        } else {
          const cred = await createUserWithEmailAndPassword(
            auth,
            cleanEmail,
            payload.password
          );
          createdUser = cred.user;
          createdNewAuthUser = true;
        }

        const uid = sanitizeId(createdUser.uid);

        const writePromise = (async () => {
          await updateProfile(createdUser, { displayName: cleanName }).catch(
            () => {}
          );
          const nowIso = new Date().toISOString().slice(0, 40);
          const existingUserSnap = await getDoc(doc(db, 'users', uid)).catch(
            () => null
          );
          const existingData = existingUserSnap?.exists()
            ? (existingUserSnap.data() as Record<string, unknown>)
            : null;
          const existingCreatedAt = existingData?.createdAt;
          const existingRegisteredAt =
            typeof existingData?.registeredAt === 'string' &&
            existingData.registeredAt
              ? existingData.registeredAt
              : nowIso;

          const userDocPayload: Record<string, unknown> = {
            uid,
            fullName: cleanName,
            displayName: cleanName,
            birthPlaceDate: cleanBirth,
            phone: cleanPhone,
            email: cleanEmail,
            plateNumber: cleanPlate,
            motorName: cleanMotor,
            motorColor: cleanColor,
            selfiePhotoUrl: cleanSelfie,
            ...(cleanVehiclePhoto ? { vehiclePhotoUrl: cleanVehiclePhoto } : {}),
            role: 'driver',
            statusUser: 'driver',
            registeredAt: existingRegisteredAt,
            createdAt: existingCreatedAt || serverTimestamp(),
            updatedAt: serverTimestamp(),
          };
          if (!existingData) {
            userDocPayload.accountStatus = 'active';
            userDocPayload.isBlocked = false;
          }

          await setDoc(doc(db, 'users', uid), userDocPayload, { merge: true });

          await setDoc(
            doc(db, 'users', uid, 'private', 'info'),
            {
              uid,
              email: cleanEmail,
              phone: cleanPhone,
              savedAddress: '',
              updatedAt: serverTimestamp(),
            },
            { merge: true }
          );

          const existingDriverSnap = await getDoc(doc(db, 'drivers', uid)).catch(
            () => null
          );
          if (existingDriverSnap && existingDriverSnap.exists()) {
            await setDoc(
              doc(db, 'drivers', uid),
              {
                uid,
                displayName: cleanName.slice(0, 100),
                phone: cleanPhone,
                ...(cleanSelfie ? { selfiePhotoUrl: cleanSelfie } : {}),
                ...(cleanVehiclePhoto ? { vehiclePhotoUrl: cleanVehiclePhoto } : {}),
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          } else {
            await setDoc(
              doc(db, 'drivers', uid),
              {
                uid,
                displayName: cleanName.slice(0, 100),
                phone: cleanPhone,
                ...(cleanSelfie ? { selfiePhotoUrl: cleanSelfie } : {}),
                ...(cleanVehiclePhoto ? { vehiclePhotoUrl: cleanVehiclePhoto } : {}),
                isOnline: false,
                accountStatus: 'active',
                isBlocked: false,
                systemButtonUnlocked: false,
                mitraPackageType: 'none',
                mitraPackageStatus: 'locked',
                mitraVerificationMessage:
                  'Terdaftar sebagai Driver. Beli Paket Hemat (MINI / HEMAT / JUARA) untuk membuka GO ONLINE.',
                updatedAt: serverTimestamp(),
              },
              { merge: true }
            );
          }

          setUserRole('driver');
          setUserProfile({
            uid,
            fullName: cleanName,
            displayName: cleanName,
            birthPlaceDate: cleanBirth,
            phone: cleanPhone,
            email: cleanEmail,
            plateNumber: cleanPlate,
            motorName: cleanMotor,
            motorColor: cleanColor,
            selfiePhotoUrl: cleanSelfie,
            vehiclePhotoUrl: cleanVehiclePhoto,
            role: 'driver',
            statusUser: 'driver',
            accountStatus: 'active',
            isBlocked: false,
            registeredAt: existingRegisteredAt,
          });
          setUser(createdUser);
        })();

        registrationInProgressRef.current.set(uid, writePromise);
        try {
          await writePromise;
        } finally {
          registrationInProgressRef.current.delete(uid);
        }

        let verificationSent = false;
        if (!createdUser.emailVerified) {
          verificationSent = await sendEmailVerification(createdUser)
            .then(() => true)
            .catch(() => false);
        }
        setEmailVerified(Boolean(createdUser.emailVerified));

        return {
          ok: true,
          role: 'driver',
          emailVerified: createdUser.emailVerified,
          verificationSent,
          message: !createdUser.emailVerified
            ? 'Cek email untuk verifikasi, setelah verifikasi baru bisa Simpan'
            : undefined,
        };
      } catch (error) {
        if (createdNewAuthUser) {
          await signOut(auth).catch(() => {});
        }
        const friendly = mapFirebaseAuthError(error, 'register');
        setAuthError(friendly);
        return { ok: false, error: friendly };
      } finally {
        releaseGlobalReg();
        if (pendingGlobalRegistrationRef.current === globalRegLock) {
          pendingGlobalRegistrationRef.current = null;
        }
        setAuthBusy(false);
      }
    },
    []
  );

  const loginWithEmailAndPassword = useCallback(
    async (emailRaw: string, password: string): Promise<AuthActionResult> => {
      setAuthError('');
      setIsBlockedDriverAccount(false);
      setAuthBusy(true);
      const cleanEmail = emailRaw.trim().toLowerCase();

      try {
        const cred = await signInWithEmailAndPassword(
          auth,
          cleanEmail,
          password
        );
        if (!cred.user) {
          return { ok: false, error: 'Gagal login. Silakan coba lagi.' };
        }
        if (pendingGoogleCredRef.current) {
          const googleCred = pendingGoogleCredRef.current;
          pendingGoogleCredRef.current = null;
          await linkWithCredential(cred.user, googleCred).catch(() => {});
        }
        await cred.user.reload().catch(() => {});
        await cred.user.getIdToken(true).catch(() => {});

        const activeSignedUser = auth.currentUser || cred.user;
        const res = await syncUserDocument(activeSignedUser);
        if (!res.allowed) {
          return {
            ok: false,
            error: BLOCKED_DRIVER_LOGIN_ERROR,
          };
        }
        const verified = Boolean(activeSignedUser.emailVerified);
        setUser(activeSignedUser);
        setEmailVerified(verified);
        setIsCloudAdmin(isFirebaseAdminUser(activeSignedUser));
        return {
          ok: true,
          role: res.role,
          emailVerified: verified,
          message: !verified
            ? 'Cek email untuk verifikasi, setelah verifikasi baru bisa Simpan'
            : undefined,
        };
      } catch (error) {
        const friendly = mapFirebaseAuthError(error, 'login');
        setAuthError(friendly);
        return { ok: false, error: friendly };
      } finally {
        setAuthBusy(false);
      }
    },
    [syncUserDocument]
  );

  const resendVerificationEmail = useCallback(async (): Promise<{
    ok: boolean;
    message: string;
  }> => {
    const active = auth.currentUser;
    if (!active) {
      return {
        ok: false,
        message: 'Belum ada akun Firebase yang login.',
      };
    }
    await active.reload().catch(() => {});
    if (active.emailVerified) {
      await active.getIdToken(true).catch(() => {});
      setUser(auth.currentUser);
      setEmailVerified(true);
      setIsCloudAdmin(isFirebaseAdminUser(active));
      return {
        ok: true,
        message: 'Email sudah terverifikasi! Status Simpan sudah siap.',
      };
    }
    try {
      await sendEmailVerification(active);
      return {
        ok: true,
        message:
          'Email verifikasi sudah dikirim. Cek email untuk verifikasi, setelah verifikasi baru bisa Simpan.',
      };
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Gagal mengirim email verifikasi. Coba lagi sebentar.';
      return { ok: false, message: msg };
    }
  }, []);

  const refreshVerificationStatus = useCallback(async (): Promise<{
    emailVerified: boolean;
    user: User | null;
  }> => {
    const active = auth.currentUser;
    if (!active) {
      setEmailVerified(false);
      return { emailVerified: false, user: null };
    }
    await active.reload().catch(() => {});
    await active.getIdToken(true).catch(() => {});
    const refreshed = auth.currentUser || active;
    const verified = Boolean(refreshed.emailVerified);
    setUser(refreshed);
    setEmailVerified(verified);
    setIsCloudAdmin(isFirebaseAdminUser(refreshed));
    return { emailVerified: verified, user: refreshed };
  }, []);

  const upgradeToDriver = useCallback(async (): Promise<AuthActionResult> => {
    const activeUser = user || auth.currentUser;
    if (!activeUser) {
      return {
        ok: false,
        error: 'Silakan login terlebih dahulu untuk mendaftar jadi Driver.',
      };
    }

    setAuthBusy(true);
    try {
      await upgradeCustomerToDriverInFirestore(activeUser, {
        displayName:
          userProfile?.fullName ||
          userProfile?.displayName ||
          activeUser.displayName ||
          undefined,
        phone: userProfile?.phone || undefined,
      });
      setUserRole('driver');
      setUserProfile((prev) =>
        prev
          ? { ...prev, role: 'driver', statusUser: 'driver' }
          : prev
      );
      return { ok: true, role: 'driver' };
    } catch (error) {
      const msg =
        error instanceof Error
          ? error.message
          : 'Gagal mengubah role ke Driver di Firebase.';
      return { ok: false, error: msg };
    } finally {
      setAuthBusy(false);
    }
  }, [user, userProfile]);

  const signOutGoogle = useCallback(async () => {
    setAuthBusy(true);
    try {
      await signOut(auth);
      setUser(null);
      setEmailVerified(false);
      setUserProfile(null);
      setIsCloudAdmin(false);
      setUserRole('customer');
    } finally {
      setAuthBusy(false);
    }
  }, []);

  const triggerBlockedSignOut = useCallback(async (reason?: string) => {
    setIsBlockedDriverAccount(true);
    setAuthError(
      reason ||
        'Akun driver Anda telah DIBLOKIR PERMANEN oleh Admin MUBA.JEK. Anda tidak dapat login dan tidak dapat menerima orderan lagi selamanya.'
    );
    try {
      await signOut(auth);
    } catch {
      // Ignore sign-out errors
    }
    setUser(null);
    setEmailVerified(false);
    setUserProfile(null);
    setIsCloudAdmin(false);
    setUserRole('customer');
  }, []);

  const updateUserRole = useCallback(
    async (nextRole: FirebaseUserRole) => {
      if (!user) return;
      const uid = sanitizeId(user.uid);
      if (!uid) return;
      const userPath = `users/${uid}`;
      try {
        const safeName = (
          user.displayName ||
          user.email?.split('@')[0] ||
          'Pengguna MUBA.JEK'
        )
          .trim()
          .slice(0, 120);
        await setDoc(
          doc(db, 'users', uid),
          {
            displayName: safeName,
            role: nextRole,
            statusUser: nextRole,
            updatedAt: serverTimestamp(),
          },
          { merge: true }
        );
        setUserRole(nextRole);
      } catch (error) {
        handleFirestoreError(error, OperationType.UPDATE, userPath);
      }
    },
    [user]
  );

  return (
    <FirebaseContext.Provider
      value={{
        user,
        emailVerified,
        authReady,
        userRole,
        userProfile,
        isCloudAdmin,
        isBlockedDriverAccount,
        authBusy,
        authError,
        signInWithGoogle,
        registerWithEmailAndPassword,
        loginWithEmailAndPassword,
        resendVerificationEmail,
        refreshVerificationStatus,
        upgradeToDriver,
        signOutGoogle,
        triggerBlockedSignOut,
        updateUserRole,
        clearAuthError,
      }}
    >
      {children}
    </FirebaseContext.Provider>
  );
}

export function useFirebase(): FirebaseContextValue {
  const ctx = useContext(FirebaseContext);
  if (!ctx) {
    throw new Error('useFirebase harus digunakan di dalam FirebaseProvider.');
  }
  return ctx;
}
