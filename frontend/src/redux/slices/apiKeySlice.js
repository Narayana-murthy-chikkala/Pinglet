import { createAsyncThunk, createSlice } from '@reduxjs/toolkit'
import apiKeyService, { apiKeyError } from '../../services/apiKeyService.js'
import { sessionCleared } from './authSlice.js'

export const loadApiKeys = createAsyncThunk(
  'apiKeys/load',
  async ({ applicationId, ...filters }, { signal, rejectWithValue }) => {
    try {
      return await apiKeyService.list(applicationId, filters, signal)
    } catch (error) {
      return rejectWithValue(apiKeyError(error))
    }
  },
)

const idleOperation = { status: 'idle', requestId: null, error: null }
const initialState = {
  records: [],
  pagination: null,
  query: null,
  status: 'idle',
  requestId: null,
  error: null,
  operation: idleOperation,
}

const apiKeySlice = createSlice({
  name: 'apiKeys',
  initialState,
  reducers: {
    apiKeyOperationStarted(state, { payload: requestId }) {
      state.operation = { status: 'pending', requestId, error: null }
    },
    apiKeyOperationFinished(state, { payload: { requestId, status, error = null } }) {
      if (state.operation.requestId === requestId) {
        state.operation = { status, requestId: null, error }
      }
    },
    resetApiKeyOperation(state) {
      state.operation = idleOperation
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(sessionCleared, () => initialState)
      .addCase(loadApiKeys.pending, (state, { meta }) => {
        state.query = meta.arg
        state.status = 'pending'
        state.requestId = meta.requestId
        state.error = null
      })
      .addCase(loadApiKeys.fulfilled, (state, { meta, payload }) => {
        if (state.requestId !== meta.requestId) return
        state.records = payload.apiKeys
        state.pagination = payload.pagination
        state.status = 'succeeded'
        state.requestId = null
      })
      .addCase(loadApiKeys.rejected, (state, { meta, payload }) => {
        if (state.requestId !== meta.requestId) return
        state.status = meta.aborted ? 'idle' : 'failed'
        state.error = meta.aborted ? null : payload
        state.requestId = null
      })
  },
})

export const { apiKeyOperationStarted, apiKeyOperationFinished, resetApiKeyOperation } = apiKeySlice.actions
export default apiKeySlice.reducer
