// The calls about one student's evaluation in a session, and their next assignment (T2.4). An admin has the first two
// under their own address, and no assignment.
import type { ApiResult, Schemas } from '../../../platform/api/client.ts';
import type { Requests, SessionAt } from '../session-api.ts';

export type StudentEvaluation = Schemas['StudentEvaluation'];
export type Assignment = Schemas['Assignment'];

export interface EvaluationCalls {
  readonly read: (at: SessionAt, studentId: string) => Promise<ApiResult<StudentEvaluation>>;
  /** From the version the page shows, so a colleague's change is never overwritten unseen. */
  readonly save: (
    at: SessionAt,
    studentId: string,
    body: Schemas['SaveEvaluationRequest'],
  ) => Promise<ApiResult<StudentEvaluation>>;
  readonly assign: (
    studentId: string,
    body: Schemas['ReplaceAssignmentRequest'],
  ) => Promise<ApiResult<Assignment>>;
}

export const evaluationCalls = (api: Requests, role: 'teacher' | 'admin'): EvaluationCalls => ({
  read: ({ sectionId, heldOn, startsMinute }, studentId) =>
    api.request<StudentEvaluation>((client, init) =>
      client.GET(
        `/api/${role}/class-sessions/{sectionId}/{heldOn}/{startsMinute}/evaluations/{studentId}`,
        { ...init, params: { path: { sectionId, heldOn, startsMinute, studentId } } },
      ),
    ),
  save: ({ sectionId, heldOn, startsMinute }, studentId, body) =>
    api.request<StudentEvaluation>((client, init) =>
      client.PUT(
        `/api/${role}/class-sessions/{sectionId}/{heldOn}/{startsMinute}/evaluations/{studentId}`,
        { ...init, params: { path: { sectionId, heldOn, startsMinute, studentId } }, body },
      ),
    ),
  assign: (studentId, body) =>
    api.request<Assignment>((client, init) =>
      client.PUT('/api/teacher/students/{studentId}/assignment', {
        ...init,
        params: { path: { studentId } },
        body,
      }),
    ),
});
