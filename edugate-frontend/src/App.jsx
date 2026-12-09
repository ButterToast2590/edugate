import { Routes, Route, Navigate } from 'react-router-dom'
import Landing from './pages/Landing'
import AdminDashboard from './pages/AdminDashboard'
import FacultyDashboard from './pages/FacultyDashboard'
import Register from './pages/Register'
import StudentDashboard from './pages/StudentDashboard'
import CashierDashboard from './pages/CashierDashboard'
import RequireRole from './components/RequireRole'

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Landing openLogin />} />
      <Route path="/login/student" element={<Landing openLogin />} />
      <Route path="/login/staff" element={<Landing openLogin />} />
      <Route path="/register" element={<Register />} />
      <Route path="/admin" element={<RequireRole roles={['admin']}><AdminDashboard /></RequireRole>} />
      <Route path="/school-personnel" element={<RequireRole roles={['faculty']}><FacultyDashboard /></RequireRole>} />
      <Route path="/faculty" element={<Navigate to="/school-personnel" replace />} />
      <Route path="/cashier" element={<RequireRole roles={['cashier']}><CashierDashboard /></RequireRole>} />
      <Route path="/student" element={<RequireRole roles={['student']}><StudentDashboard /></RequireRole>} />
    </Routes>
  )
}