import { Routes, Route } from 'react-router-dom'
import Landing from './pages/Landing'
import Placeholder from './pages/Placeholder'
import AdminDashboard from './pages/AdminDashboard'
import Register from './pages/Register'
import StudentDashboard from './pages/StudentDashboard'
import RequireRole from './components/RequireRole'

function Protected({ role, title }) {
  return (
    <RequireRole roles={[role]}>
      <Placeholder title={title} />
    </RequireRole>
  )
}

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Landing openLogin />} />
      <Route path="/register" element={<Register />} />
      <Route path="/admin" element={<RequireRole roles={['admin']}><AdminDashboard /></RequireRole>} />
      <Route path="/faculty" element={<Protected role="faculty" title="Faculty Portal" />} />
      <Route path="/cashier" element={<Protected role="cashier" title="Cashier Portal" />} />
      <Route path="/student" element={<RequireRole roles={['student']}><StudentDashboard /></RequireRole>} />
    </Routes>
  )
}