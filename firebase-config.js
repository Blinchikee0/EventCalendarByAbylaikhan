/*
 * firebase-config.js
 * ───────────────────────────────────────────────────────────────
 * Реальная конфигурация проекта Firebase (eventcalendarbyabylaikhan).
 * События сохраняются в Firestore и синхронизируются между всеми
 * пользователями в реальном времени.
 *
 * ВАЖНО: чтобы люди могли создавать и видеть события, в Firestore
 * должны быть разрешены чтение и запись. В консоли Firebase:
 *   Build → Firestore Database → Rules → вставьте и опубликуйте:
 *
 *     rules_version = '2';
 *     service cloud.firestore {
 *       match /databases/{database}/documents {
 *         match /events/{doc} {
 *           allow read, write: if true;
 *         }
 *       }
 *     }
 *
 * (Это открытый доступ к коллекции events — подходит для публичного
 *  календаря. Ключи ниже клиентские и не являются секретом.)
 */
window.FIREBASE_CONFIG = {
  apiKey: "AIzaSyDnDhpz7O4DnPGYrdey7eQnGsOoeqjis9M",
  authDomain: "eventcalendarbyabylaikhan.firebaseapp.com",
  projectId: "eventcalendarbyabylaikhan",
  storageBucket: "eventcalendarbyabylaikhan.firebasestorage.app",
  messagingSenderId: "896477164589",
  appId: "1:896477164589:web:99a5c6a1026487449374a4",
  measurementId: "G-CV4PY99FF1"
};

// Название коллекции Firestore, где хранятся события.
window.FIREBASE_COLLECTION = "events";
