// The projects barrel: only what a foreign consumer needs (charter §3; spec 008). Each export names
// its consumer. The consumers come from the old app at SOURCE_SHA, listed in reports/008-report.md.

// app.routes.ts (the office shell's projects children). Routed pages are NOT exported: a barrel
// export would pull the page into the initial bundle through app.routes.ts.
export { projectsRoutes } from './projects.routes';

// finance (boq-generate, budget-line-form, invoice-form, ledger-post, variation-raise);
// notifications (notification-deep-link: the ProjectTask and ProjectStage cases).
export { ProjectStageService } from './data/project-stage.service';
export { ProjectTaskService } from './data/project-task.service';

// layouts (app-shell palette-sources: ProjectsCommandSource).
export { ProjectSearchService } from './data/project-search.service';
export type { ProjectWithCode } from './data/project-search.service';

// Future: crm (009) — brief page, dashboard, scheduler, client hub, meetings rail, quick create;
// dashboard (010).
export { ProjectService } from './data/project.service';
export type {
  CreateProjectRequest,
  Project,
  ProjectStatus,
  ProjectTask,
  ProjectTaskStatus,
} from './model/project.model';

// Future: crm (009) — brief attachments.
export { DocumentFoldersService, ProjectDocumentsService } from './data/documents.service';
export type { ProjectDocument } from './data/documents.service';

// crmp C-7: crm artifact unlink compares the link's author with the caller's employee id (`me()`).
export { ProjectAccessStore } from './stores/project-access.store';

// layouts (sidebar): the "Shared with me" nav entry shows only when the caller has grants (crmp P1-B).
// A loader, not the class: the store and its service stay out of the initial bundle.
export const loadMyAccessGrantsStore = () =>
  import('./stores/my-access-grants.store').then((m) => m.MyAccessGrantsStore);

// sites (NEW-FEATURE-1): survey capabilities compare the caller's project level and the project's
// liveness (site-capabilities.ts, the list's create gate).
export { isProjectClosed, levelAtLeast, toProjectLevel } from './model/project-actions';
export type { ProjectLevel } from './model/project-actions';

// sites (crmp P1-B): survey capabilities, the list's project filter and the survey documents read a
// grantee's claims from the grant (the token does not carry them).
export { claimCheck, grantCovers } from './model/project-access';
// sites routes (crmp P1-B): the Sites list and a survey open to an Active whole-project Sites grant.
export { ProjectGrantGuard } from './project-grant.guard';
export type { AccessArea, ProjectAccess } from './model/access-grant.model';

// Future: dashboard (010).
export { StageGateConditionService } from './data/stage-gate-condition.service';
export { TaskGateConditionService } from './data/task-gate-condition.service';
// crm (CRM-R1): the client hub's journey reads the project's stages and the CRM gates they wait on.
export type { ConditionType, GateCondition, ProjectStage } from './model/project.model';

// LC-1: the lead-convert wizard (CRM) builds a project's scope of work before the project exists, then
// creates and confirms it. The service and types are eager; the editor is a lazy loader, because a
// component exported here would land in the initial bundle through app.routes.ts.
export { ScopeOfWorkService } from './data/scope-of-work.service';
export { ScopeOfWorkStatus } from './model/scope-of-work.model';
export type {
  ScopeOfWork,
  ScopeOfWorkItem,
  SowTemplateOption,
  UpdateScopeOfWorkHeaderRequest,
} from './model/scope-of-work.model';
export type { SowItemUpdate } from './ui/scope-of-work/sow-items-table.component';
export type { SowDraftEditorComponent } from './ui/scope-of-work/sow-draft-editor.component';
export const loadSowDraftEditor = () =>
  import('./ui/scope-of-work/sow-draft-editor.component').then((m) => m.SowDraftEditorComponent);
