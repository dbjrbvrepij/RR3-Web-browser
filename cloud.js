import { initializeApp } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-app.js";
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword,
  signInWithEmailAndPassword, signInWithRedirect, GoogleAuthProvider,
  signOut, updateProfile, getIdTokenResult, sendEmailVerification, sendPasswordResetEmail
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-auth.js";
import {
  getFirestore, doc, getDoc, onSnapshot, updateDoc, serverTimestamp
} from "https://www.gstatic.com/firebasejs/13.5.1/firebase-firestore.js";
import { getFunctions, httpsCallable } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-functions.js";
import { getStorage, ref, uploadBytes, getDownloadURL } from "https://www.gstatic.com/firebasejs/13.5.1/firebase-storage.js";

export function createRoyalRollCloud(config, enabled) {
  if (!enabled) return null;
  const app = initializeApp(config);
  const auth = getAuth(app);
  const db = getFirestore(app);
  const functions = getFunctions(app, "asia-south1");
  const storage = getStorage(app);
  const call = (name, data = {}) => httpsCallable(functions, name)(data).then(result => result.data);
  let currentUser = null;
  const profileCallbacks = new Set();
  let profileUnsub = null;
  onAuthStateChanged(auth, async user => {
    currentUser = user;
    if (profileUnsub) profileUnsub();
    if (user) {
      try { await call("ensureProfile", {}); } catch (error) { console.warn("Profile setup:", error); }
      profileUnsub = onSnapshot(doc(db, "profiles", user.uid), snap => {
        const profile = snap.exists() ? snap.data() : null;
        profileCallbacks.forEach(fn => fn(user, profile));
      });
    } else {
      profileCallbacks.forEach(fn => fn(null, null));
    }
  });
  return {
    app, auth, db, storage,
    get user() { return currentUser; },
    onAuth(callback) { profileCallbacks.add(callback); return () => profileCallbacks.delete(callback); },
    async createAccount(email, password, username) {
      const credential = await createUserWithEmailAndPassword(auth, email, password);
      await updateProfile(credential.user, { displayName: username });
      await call("ensureProfile", { username });
      await sendEmailVerification(credential.user);
      return credential.user;
    },
    async signIn(email, password) { const user = (await signInWithEmailAndPassword(auth, email, password)).user; await user.reload(); await user.getIdToken(true); return user; },
    async resendVerification() { if (!auth.currentUser) throw new Error("Sign in first."); if (auth.currentUser.emailVerified) throw new Error("Your email is already verified."); return sendEmailVerification(auth.currentUser); },
    async resetPassword(email) { if (!email) throw new Error("Enter your email address first."); return sendPasswordResetEmail(auth, email); },
    async signInGoogle() { await signInWithRedirect(auth, new GoogleAuthProvider()); },
    async signOut() { return signOut(auth); },
    async adminClaim() { const token = await getIdTokenResult(auth.currentUser, true); return token.claims.admin === true; },
    call,
    watchRoom(code, callback, errorCallback) {
      return onSnapshot(doc(db, "rooms", code), snap => callback(snap.exists() ? { id: snap.id, ...snap.data() } : null), errorCallback);
    },
    async updateCosmetic(fields) {
      if (!auth.currentUser) throw new Error("Sign in first.");
      await updateDoc(doc(db, "profiles", auth.currentUser.uid), { ...fields, updatedAt: serverTimestamp() });
    },
    async uploadSquareImage(file, purpose, size = 512) {
      if (!auth.currentUser) throw new Error("Sign in first.");
      if (!file || !["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("Choose a PNG, JPG or WebP image.");
      if (file.size > 10 * 1024 * 1024) throw new Error("Choose an image under 10 MB.");
      const bitmap = await createImageBitmap(file);
      const canvas = document.createElement("canvas"); canvas.width = size; canvas.height = size;
      const ctx = canvas.getContext("2d");
      const side = Math.min(bitmap.width, bitmap.height);
      const sx = (bitmap.width - side) / 2, sy = (bitmap.height - side) / 2;
      ctx.drawImage(bitmap, sx, sy, side, side, 0, 0, size, size); bitmap.close?.();
      const blob = await new Promise(resolve => canvas.toBlob(resolve, "image/webp", 0.84));
      if (!blob) throw new Error("Could not process this image.");
      const fileRef = ref(storage, `users/${auth.currentUser.uid}/cosmetics/${purpose}.webp`);
      await uploadBytes(fileRef, blob, { contentType: "image/webp" });
      return getDownloadURL(fileRef);
    },
    async uploadAvatar(file) {
      const url = await this.uploadSquareImage(file, "avatar", 256);
      await this.updateCosmetic({ avatarUrl: url });
      return url;
    },
    async uploadDiceSkin(file) {
      const url = await this.uploadSquareImage(file, "dice-skin", 512);
      await this.updateCosmetic({ diceSkinUrl: url });
      return url;
    },
    async uploadCelebration(file, clipStartSeconds) {
      if (!auth.currentUser) throw new Error("Sign in first.");
      if (file.size > 25 * 1024 * 1024) throw new Error("Choose a video under 25 MB.");
      const ext = (file.name.split(".").pop() || "mp4").toLowerCase().replace(/[^a-z0-9]/g, "") || "mp4";
      const fileRef = ref(storage, `users/${auth.currentUser.uid}/uploads/celebration/source-${Date.now()}.${ext}`);
      await uploadBytes(fileRef, file, { contentType: file.type, customMetadata: { clipStartSeconds: String(Math.max(0, Number(clipStartSeconds) || 0)) } });
      return true;
    }
  };
}
