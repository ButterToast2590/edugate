import { Routes, Route } from 'react-router-dom'
import Landing from './pages/Landing'
import Login from './pages/Login'
import Placeholder from './pages/Placeholder'
import RequireRole from './components/RequireRole'
import AdminDashboard from './pages/AdminDashboard'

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
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Placeholder title="Register (new enrollees)" />} />
      <Route path="/admin" element={<RequireRole roles={['admin']}><AdminDashboard /></RequireRole>} />
      <Route path="/faculty" element={<Protected role="faculty" title="Faculty Portal" />} />
      <Route path="/cashier" element={<Protected role="cashier" title="Cashier Portal" />} />
      <Route path="/student" element={<Protected role="student" title="Student Portal" />} />
    </Routes>
  )
}