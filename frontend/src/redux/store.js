import { configureStore } from '@reduxjs/toolkit'
import authReducer, { sessionReceived, sessionCleared } from './slices/authSlice.js'
import applicationReducer from './slices/applicationSlice.js'
import apiKeyReducer from './slices/apiKeySlice.js'
import { configureAuth } from '../services/api.js'

export const store = configureStore({
  reducer: { auth: authReducer, applications: applicationReducer, apiKeys: apiKeyReducer },
  devTools: false,
})

configureAuth({
  getAccessToken: () => store.getState().auth.accessToken,
  onSession: (session) => store.dispatch(sessionReceived(session)),
  onClear: () => store.dispatch(sessionCleared()),
})
