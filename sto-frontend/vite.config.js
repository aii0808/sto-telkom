import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  build: {
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: 'vendor-react', test: /node_modules[\\/](react|react-dom|react-router-dom)/ },
            { name: 'vendor-supabase', test: /node_modules[\\/]@supabase/ },
            { name: 'vendor-leaflet', test: /node_modules[\\/](leaflet|react-leaflet|leaflet\.markercluster)/ },
            { name: 'vendor-qrcode', test: /node_modules[\\/]html5-qrcode/ },
            { name: 'vendor-icons', test: /node_modules[\\/]lucide-react/ }
          ]
        }
      }
    }
  }
})