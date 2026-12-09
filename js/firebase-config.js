// Paste your Firebase web app config here to turn on real, shared circles.
// Firebase console → Project settings → General → Your apps → Web app → SDK setup → Config.
//
// While this is left as `null`, Self/Status runs in local mode: everything is kept
// in this browser only, and each browser tab acts as a separate person.
//
// These values are not secrets — they identify the project. Access is controlled
// by firestore.rules, so deploy those rules before sharing the app.

export const firebaseConfig = null;

// export const firebaseConfig = {
//   apiKey: "…",
//   authDomain: "your-project.firebaseapp.com",
//   projectId: "your-project",
//   storageBucket: "your-project.appspot.com",
//   messagingSenderId: "…",
//   appId: "…",
// };
