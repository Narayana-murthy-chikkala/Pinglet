import { createAsyncThunk, createSlice } from '@reduxjs/toolkit'
import authService from '../../services/authService.js'
import { authenticationError } from '../../services/api.js'

export const initializeSession = createAsyncThunk('auth/initialize', async (_, { rejectWithValue }) => {
  try {
    await authService.refresh()
    return await authService.me()
  } catch (error) {
    return rejectWithValue(error.response?.status === 401 ? null : authenticationError(error))
  }
}, {
  condition: (_, { getState }) => !getState().auth.initialized && !getState().auth.initializing,
})

export const login = createAsyncThunk('auth/login', async (credentials, { rejectWithValue }) => {
  try {
    await authService.login(credentials)
  } catch (error) {
    return rejectWithValue(authenticationError(error))
  }
})

export const logout = createAsyncThunk('auth/logout', async (_, { rejectWithValue }) => {
  try {
    await authService.logout()
  } catch {
    return rejectWithValue({ message: 'Signed out locally, but the server could not confirm logout. Your session cookie may still be active. Please reconnect before closing this page.' })
  }
})

const authSlice = createSlice({
  name: 'auth',
  initialState: { user: null, accessToken: null, status: 'unauthenticated', initialized: false, initializing: false, loading: false, error: null },
  reducers: {
    sessionReceived(state, { payload }) {
      state.user = payload.user
      state.accessToken = payload.accessToken
      state.status = 'authenticated'
      state.error = null
    },
    sessionCleared(state) {
      state.user = null
      state.accessToken = null
      state.status = 'unauthenticated'
    },
    clearAuthError(state) { state.error = null },
  },
  extraReducers: (builder) => {
    builder
      .addCase(initializeSession.pending, (state) => { state.initializing = true })
      .addCase(initializeSession.fulfilled, (state, { payload }) => {
        if (state.accessToken) state.user = payload
        state.initialized = true
        state.initializing = false
      })
      .addCase(initializeSession.rejected, (state, { payload }) => {
        state.user = null
        state.accessToken = null
        state.status = 'unauthenticated'
        state.initialized = true
        state.initializing = false
        state.error = payload
      })
      .addCase(login.pending, (state) => { state.loading = true; state.error = null })
      .addCase(login.fulfilled, (state) => { state.loading = false })
      .addCase(login.rejected, (state, { payload }) => { state.loading = false; state.error = payload })
      .addCase(logout.pending, (state) => { state.loading = true; state.error = null })
      .addCase(logout.fulfilled, (state) => { state.loading = false })
      .addCase(logout.rejected, (state, { payload }) => { state.loading = false; state.error = payload })
  },
})

export const { sessionReceived, sessionCleared, clearAuthError } = authSlice.actions
export default authSlice.reducer
