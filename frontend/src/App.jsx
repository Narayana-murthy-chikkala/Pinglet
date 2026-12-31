import { Link, Route, Routes } from 'react-router-dom'
import Landing from './pages/Landing.jsx'
import Login from './pages/Login.jsx'
import Register from './pages/Register.jsx'

function RoutePlaceholder({ title }) {
  return <main className="grid min-h-screen place-items-center px-5"><div className="text-center"><h1 className="text-2xl font-semibold text-slate-900">{title}</h1><p className="mt-2 text-sm text-slate-600">This page will be available in a later step.</p><Link className="mt-5 inline-block text-sm font-medium text-blue-700 hover:text-blue-800" to="/">Return to NotifyHub</Link></div></main>
}

function App() {
  return <Routes>
    <Route path="/" element={<Landing />} />
    <Route path="/login" element={<Login />} />
    <Route path="/register" element={<Register />} />
    <Route path="*" element={<RoutePlaceholder title="Page not found" />} />
  </Routes>
}

export default App
