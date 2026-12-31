import { createAsyncThunk, createSlice } from '@reduxjs/toolkit'
import applicationService, { applicationError } from '../../services/applicationService.js'
import { sessionCleared } from './authSlice.js'

export const loadApplications = createAsyncThunk(
  'applications/load',
  async (query, { signal, rejectWithValue }) => {
    try {
      return await applicationService.list(query, signal)
    } catch (error) {
      return rejectWithValue(applicationError(error))
    }
  },
)

export const saveApplication = createAsyncThunk(
  'applications/save',
  async ({ action, id, values }, { rejectWithValue }) => {
    try {
      if (action === 'create') return await applicationService.create(values)
      if (action === 'edit') return await applicationService.update(id, values)
      return await applicationService.setStatus(id, values.isActive)
    } catch (error) {
      return rejectWithValue(applicationError(error))
    }
  },
  {
    condition: (_, { getState }) => {
      const { auth, applications } = getState()
      return auth.status === 'authenticated' && applications.mutation.status !== 'pending'
    },
  },
)

const idleMutation = { status: 'idle', action: null, requestId: null, error: null }
const initialState = {
  records: [],
  pagination: null,
  query: null,
  status: 'idle',
  requestId: null,
  error: null,
  mutation: idleMutation,
}

const applicationSlice = createSlice({
  name: 'applications',
  initialState,
  reducers: {
    resetApplicationMutation(state) {
      state.mutation = idleMutation
    },
  },
  extraReducers: (builder) => {
    builder
      .addCase(sessionCleared, () => initialState)
      .addCase(loadApplications.pending, (state, { meta }) => {
        state.query = meta.arg
        state.status = 'pending'
        state.requestId = meta.requestId
        state.error = null
      })
      .addCase(loadApplications.fulfilled, (state, { meta, payload }) => {
        if (state.requestId !== meta.requestId) return
        state.records = payload.applications
        state.pagination = payload.pagination
        state.status = 'succeeded'
        state.requestId = null
      })
      .addCase(loadApplications.rejected, (state, { meta, payload }) => {
        if (state.requestId !== meta.requestId) return
        state.status = meta.aborted ? 'idle' : 'failed'
        state.error = meta.aborted ? null : payload
        state.requestId = null
      })
      .addCase(saveApplication.pending, (state, { meta }) => {
        state.mutation = { status: 'pending', action: meta.arg.action, requestId: meta.requestId, error: null }
      })
      .addCase(saveApplication.fulfilled, (state, { meta }) => {
        if (state.mutation.requestId !== meta.requestId) return
        state.mutation.status = 'succeeded'
        state.mutation.requestId = null
      })
      .addCase(saveApplication.rejected, (state, { meta, payload }) => {
        if (state.mutation.requestId !== meta.requestId) return
        state.mutation.status = 'failed'
        state.mutation.error = payload
        state.mutation.requestId = null
      })
  },
})

export const { resetApplicationMutation } = applicationSlice.actions
export default applicationSlice.reducer
