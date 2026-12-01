import { Suspense, lazy } from 'react'
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router'
import { motion } from 'motion/react'
import { AppProvider, useApp } from './state/AppContext'
import { ToastContainer } from './components/common/ToastContainer'
import { IosPwaTopBlurFix } from './components/common/IosPwaTopBlurFix'
import { PixelLoadingIndicator } from './components/common/PixelIcon'
import { GalleryPage } from './pages/GalleryPage'

const EditorPage = lazy(() =>
  import('./pages/EditorPage').then((m) => ({ default: m.EditorPage }))
)
const ProjectDetailPage = lazy(() =>
  import('./pages/ProjectDetailPage').then((m) => ({
    default: m.ProjectDetailPage,
  }))
)
const SettingsPage = lazy(() =>
  import('./pages/SettingsPage').then((m) => ({ default: m.SettingsPage }))
)

/**
 * Computes a coarse route-group key so switching between `/project/a` and `/project/b`
 * or `/editor/a` and `/editor/b` keeps the page shell mounted without remounting the canvas,
 * while cross-screen transitions (`/` <-> `/project/:id` <-> `/editor/:id` <-> `/settings`)
 * receive a smooth Motion fallback (`transform` + `opacity`) even when View Transition API is absent.
 */
function getRouteGroupKey(pathname: string): string {
  if (pathname.startsWith('/editor')) return 'editor'
  if (pathname.startsWith('/project/')) return 'detail'
  if (pathname.startsWith('/settings')) return 'settings'
  return 'gallery'
}

function AnimatedAppRoutes() {
  const location = useLocation()
  const { reducedMotion } = useApp()
  const supportsVT =
    typeof document !== 'undefined' && 'startViewTransition' in document
  const groupKey = getRouteGroupKey(location.pathname)

  return (
    <motion.div
      key={groupKey}
      initial={
        reducedMotion || supportsVT
          ? false
          : { opacity: 0, y: 6, scale: 0.994 }
      }
      animate={{ opacity: 1, y: 0, scale: 1 }}
      transition={
        reducedMotion || supportsVT
          ? { duration: 0 }
          : { duration: 0.24, ease: [0.22, 1, 0.36, 1] }
      }
      className="min-h-dvh w-full"
    >
      <Suspense
        fallback={
          <div className="min-h-dvh w-full flex items-center justify-center bg-[var(--bg-app)]">
            <PixelLoadingIndicator label="Loading..." />
          </div>
        }
      >
        <Routes location={location}>
          <Route path="/" element={<GalleryPage />} />
          <Route path="/gallery" element={<Navigate to="/" replace />} />
          <Route path="/editor" element={<EditorPage />} />
          <Route path="/editor/:id" element={<EditorPage />} />
          <Route path="/project/:id" element={<ProjectDetailPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </motion.div>
  )
}

/**
 * Standard startup route (`/`) is the Artwork Gallery (`GalleryPage`).
 * Selecting an artwork opens `/project/:id` via synchronized ViewTransition + Motion fallback.
 */
export function App() {
  return (
    <AppProvider>
      <IosPwaTopBlurFix />
      <BrowserRouter>
        <ToastContainer />
        <AnimatedAppRoutes />
      </BrowserRouter>
    </AppProvider>
  )
}
