import { Routes, Route } from 'react-router-dom'
import Landing from './pages/Landing'
import Login from './pages/Login'
import Placeholder from './pages/Placeholder'

export default function App() {
  return (
    <Routes>
      <Route path="/" element={<Landing />} />
      <Route path="/login" element={<Login />} />
      <Route path="/register" element={<Placeholder title="Register (new enrollees)" />} />
      <Route path="/admin" element={<Placeholder title="Administrator Portal" />} />
      <Route path="/faculty" element={<Placeholder title="Faculty Portal" />} />
      <Route path="/cashier" element={<Placeholder title="Cashier Portal" />} />
      <Route path="/student" element={<Placeholder title="Student Portal" />} />
    </Routes>
  )
}