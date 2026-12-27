import { createApp } from 'vue'
import AuthGate from './components/auth/AuthGate.vue'
import './style.css'

const app = createApp(AuthGate)
app.mount('#app')
