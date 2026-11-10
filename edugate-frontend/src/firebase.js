import { initializeApp } from 'firebase/app'
import { getAuth } from 'firebase/auth'

const firebaseConfig = {
  apiKey: "AIzaSyCLzoL3jmCDrmoMtkFpt9-j5YRSHE4PAsI",
  authDomain: "edugate-e7e3a.firebaseapp.com",
  projectId: "edugate-e7e3a",
  storageBucket: "edugate-e7e3a.firebasestorage.app",
  messagingSenderId: "910758918872",
  appId: "1:910758918872:web:e9e73d394d3c6a541e75ad"
};

const app = initializeApp(firebaseConfig)
export const auth = getAuth(app)