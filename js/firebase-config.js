// Paste your Firebase web app config here to turn on real, shared circles.
// Firebase console → Project settings → General → Your apps → Web app → SDK setup → Config.
//
// While this is left as `null`, Self/Status runs in local mode: everything is kept
// in this browser only, and each browser tab acts as a separate person.
//
// These values are not secrets — they identify the project. Access is controlled
// by firestore.rules, so deploy those rules before sharing the app.

export const firebaseConfig = null;

const firebaseConfig = {
  apiKey: "AIzaSyB8knrB-axu0sgyI3dfcVU-raQaWbdaiBc",
  authDomain: "selfstatus-bddf1.firebaseapp.com",
  projectId: "selfstatus-bddf1",
  storageBucket: "selfstatus-bddf1.firebasestorage.app",
  messagingSenderId: "527127094201",
  appId: "1:527127094201:web:a30b0403c6715b4673cc68"
};
