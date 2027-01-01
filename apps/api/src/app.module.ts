import { Module } from "@nestjs/common";
import { APP_FILTER, APP_GUARD } from "@nestjs/core";
import { LoggerModule } from "nestjs-pino";

import { AiController } from "./ai/ai.controller.js";
import { AiGatewayController } from "./ai/gateway.controller.js";
import { AiService } from "./ai/ai.service.js";
import { MeaningController } from "./ai/meaning.controller.js";
import { OrgAiController } from "./ai/org-ai.controller.js";
import { OrgAiService } from "./ai/org-ai.service.js";
import { DirectoryService } from "./scim/directory.service.js";
import { OrgScimController } from "./scim/org-scim.controller.js";
import { OrgScimService } from "./scim/org-scim.service.js";
import { ScimController } from "./scim/scim.controller.js";
import { JoinByDomainController } from "./orgs/join-by-domain.controller.js";
import { JoinByDomainService } from "./orgs/join-by-domain.service.js";
import { OrgSsoController, SsoController } from "./sso/org-sso.controller.js";
import { OrgSsoService } from "./sso/org-sso.service.js";
import { SsoSessionsService } from "./sso/sso-sessions.service.js";
import { SecretShields } from "./ai/secret-shield.service.js";
import { AiTraces } from "./ai/traces.service.js";
import { SessionGuard } from "./auth/session.guard.js";
import { ProblemFilter } from "./common/problem.filter.js";
import { DemoController } from "./demo/demo.controller.js";
import { DemoService } from "./demo/demo.service.js";
import { GithubController } from "./github/github.controller.js";
import { GithubService } from "./github/github.service.js";
import { RepoFiles } from "./github/repo-files.js";
import { SourceControlController } from "./github/source-control.controller.js";
import { SourceControlService } from "./github/source-control.service.js";
import { WebhookController } from "./github/webhook.controller.js";
import { HealthController } from "./health/health.controller.js";
import { CallsController } from "./calls/calls.controller.js";
import { CallsService } from "./calls/calls.service.js";
import { CheckpointsController } from "./history/checkpoints.controller.js";
import { ActivityService } from "./notifications/activity.service.js";
import { NotificationsController } from "./notifications/notifications.controller.js";
import { NotificationsService } from "./notifications/notifications.service.js";
import { StatusController } from "./status/status.controller.js";
import { StatusService } from "./status/status.service.js";
import { CheckpointsService } from "./history/checkpoints.service.js";
import { WhenBrokeController } from "./history/when-broke.controller.js";
import { HttpStudioController } from "./http-studio/http-studio.controller.js";
import { HttpStudioService } from "./http-studio/http-studio.service.js";
import { LiveSlots } from "./http-studio/live-slots.js";
import { logRequest } from "./common/log-request.js";
import { PageAddressesController } from "./published/page-addresses.controller.js";
import { PageAddressesService } from "./published/page-addresses.service.js";
import { AddressedController, PublishedController, PublishedReading } from "./published/published.controller.js";
import { PublishedService } from "./published/published.service.js";
import { InfraModule } from "./infra/infra.module.js";
import { JudgeController } from "./judge/judge.controller.js";
import { AccountDataService } from "./me/account-data.service.js";
import { AgentsController } from "./agents/agents.controller.js";
import { AgentsService } from "./agents/agents.service.js";
import { AgentDoor } from "./agents/agent-door.js";
import { PublicApiController } from "./agents/public-api.controller.js";
import { TelemetryController } from "./telemetry/telemetry.controller.js";
import { McpController } from "./agents/mcp.controller.js";
import { MeController } from "./me/me.controller.js";
import { MessagesController } from "./messages/messages.controller.js";
import { MessagesService } from "./messages/messages.service.js";
import { EventsGateway } from "./realtime/events.gateway.js";
import { LiveSockets } from "./realtime/live-sockets.js";
import { MetaController } from "./meta/meta.controller.js";
import { AuditService } from "./audit/audit.service.js";
import { AuditController } from "./audit/audit.controller.js";
import { AccountEventsService } from "./security/account-events.service.js";
import { RoomWatchService } from "./security/room-watch.service.js";
import { SecurityController } from "./security/security.controller.js";
import { SecurityService } from "./security/security.service.js";
import { BlobsController } from "./blobs/blobs.controller.js";
import { RunnerFilesController } from "./blobs/runner-files.controller.js";
import { GitController } from "./sandbox/git.controller.js";
import { InterviewAiReviewController } from "./interviews/interview-ai-review.controller.js";
import { InterviewAiReviewService } from "./interviews/interview-ai-review.service.js";
import { InterviewRecordingsController } from "./interviews/interview-recordings.controller.js";
import { InterviewRecordingsService } from "./interviews/interview-recordings.service.js";
import { InterviewTestsController } from "./interviews/interview-tests.controller.js";
import { InterviewTestsService } from "./interviews/interview-tests.service.js";
import { InterviewInvitesController, InterviewsController } from "./interviews/interviews.controller.js";
import { InterviewsService } from "./interviews/interviews.service.js";
import { RoomPeopleController } from "./rooms/room-people.controller.js";
import { RoomPeopleService } from "./rooms/room-people.service.js";
import { RoomsController } from "./rooms/rooms.controller.js";
import { RoomsRepository } from "./rooms/rooms.repository.js";
import { OrgPoliciesController } from "./orgs/org-policies.controller.js";
import { OrgPoliciesService } from "./orgs/org-policies.service.js";
import { LimitAlerts } from "./orgs/limit-alerts.js";
import { OrgUsageService } from "./orgs/org-usage.service.js";
import { OrgExportController } from "./orgs/org-export.controller.js";
import { OrgExportService } from "./orgs/org-export.service.js";
import { LeavingService } from "./orgs/leaving.service.js";
import { RetentionService } from "./orgs/retention.service.js";
import { UnusedFilesService } from "./blobs/unused-files.service.js";
import { UnusedRoomsService } from "./orgs/unused-rooms.service.js";
import { UsageReportsController } from "./orgs/usage-reports.controller.js";
import { RoomsService } from "./rooms/rooms.service.js";
import { CollabClient } from "./collab/collab.client.js";
import { RunnerClient } from "./runner/runner.client.js";
import { DatabasesController } from "./sandbox/databases.controller.js";
import { RoomJanitor } from "./rooms/room-janitor.js";
import { KubernetesController } from "./sandbox/kubernetes.controller.js";
import { SqliteController } from "./sandbox/sqlite.controller.js";
import { DuckdbController } from "./sandbox/duckdb.controller.js";
import { NotebooksController } from "./sandbox/notebooks.controller.js";
import { AppLinksController } from "./sandbox/app-links.controller.js";
import { AppLinksService } from "./sandbox/app-links.service.js";
import { SandboxController } from "./sandbox/sandbox.controller.js";
import { WebhooksController } from "./webhooks/webhooks.controller.js";
import { WebhooksService } from "./webhooks/webhooks.service.js";
import { DependenciesController } from "./dependencies/dependencies.controller.js";
import { ReferencesController } from "./references/references.controller.js";
import { ReferencesService } from "./references/references.service.js";
import { DependenciesService } from "./dependencies/dependencies.service.js";
import { PackagesService } from "./dependencies/packages.service.js";
import { AutomationHooksController } from "./automations/automation-hooks.controller.js";
import { RoomEventsController } from "./automations/room-events.controller.js";
import { PipelineStartsService } from "./pipelines/pipeline-starts.service.js";
import { PipelinesController } from "./pipelines/pipelines.controller.js";
import { AutomationConnectionsController } from "./automations/automation-connections.controller.js";
import { AutomationConnectionsService } from "./automations/automation-connections.service.js";
import { ConnectionsVault } from "./automations/connections-vault.js";
import { AutomationInternetController } from "./automations/automation-internet.controller.js";
import { AutomationInternetService } from "./automations/automation-internet.service.js";
import { AutomationVariablesController } from "./automations/automation-variables.controller.js";
import { AutomationVariablesService } from "./automations/automation-variables.service.js";
import { AutomationTriggersController } from "./automations/automation-triggers.controller.js";
import { AutomationTriggersService } from "./automations/automation-triggers.service.js";

const dev = process.env.NODE_ENV !== "production";

@Module({
  imports: [
    import("./admin/admin.module.js").then(({ AdminModule }) => ({ module: AdminModule })),
    LoggerModule.forRoot({
      pinoHttp: {
        level: process.env.LOG_LEVEL ?? (dev ? "debug" : "info"),
        // Session cookies and auth headers must never reach log storage.
        redact: ["req.headers.cookie", "req.headers.authorization", 'res.headers["set-cookie"]'],
        serializers: { req: logRequest },
        autoLogging: { ignore: (req) => req.url === "/api/healthz" },
        ...(dev && { transport: { target: "pino-pretty", options: { singleLine: true } } }),
      },
    }),
    InfraModule,
  ],
  controllers: [HealthController, MeaningController, PublishedController, AddressedController, PageAddressesController, AppLinksController, MeController, TelemetryController, AgentsController, McpController, PublicApiController, GithubController, MetaController, ReferencesController, RoomsController, RoomPeopleController, MessagesController, SandboxController, DatabasesController, SqliteController, DuckdbController, NotebooksController, KubernetesController, SourceControlController, WebhookController, CheckpointsController, WhenBrokeController, NotificationsController, StatusController, CallsController, AiController, AiGatewayController, OrgAiController, JoinByDomainController, SsoController, OrgScimController, ScimController, OrgSsoController, JudgeController, HttpStudioController, DemoController, AuditController, SecurityController, OrgPoliciesController, OrgExportController, UsageReportsController, WebhooksController, DependenciesController, BlobsController, RunnerFilesController, GitController, InterviewsController, InterviewInvitesController, InterviewTestsController, InterviewRecordingsController, InterviewAiReviewController, AutomationTriggersController, AutomationHooksController, RoomEventsController, AutomationConnectionsController, AutomationInternetController, AutomationVariablesController, PipelinesController],
  providers: [
    AccountDataService,
    AgentsService, AgentDoor,
    AppLinksService,
    AutomationTriggersService,
    PipelineStartsService,
    AutomationConnectionsService,
    AutomationInternetService,
    AutomationVariablesService,
    ConnectionsVault,
    AiService,
    OrgAiService,
    DirectoryService,
    OrgScimService,
    JoinByDomainService,
    OrgSsoService,
    SsoSessionsService,
    AiTraces,
    SecretShields,
    InterviewsService,
    InterviewTestsService,
    InterviewRecordingsService,
    InterviewAiReviewService,
    ActivityService,
    AuditService,
    SecurityService,
    AccountEventsService,
    RoomWatchService,
    WebhooksService,
    DependenciesService,
    PackagesService,
    ReferencesService,
    CheckpointsService,
    NotificationsService,
    StatusService,
    DemoService,
    GithubService,
    RepoFiles,
    SourceControlService,
    HttpStudioService,
    LiveSlots,
    PublishedService,
    PublishedReading,
    PageAddressesService,
    RoomJanitor,
    RoomsRepository,
    OrgPoliciesService,
    OrgExportService,
    LimitAlerts,
    OrgUsageService,
    LeavingService,
    RetentionService,
    UnusedFilesService,
    UnusedRoomsService,
    RoomsService,
    MessagesService,
    RunnerClient,
    CollabClient,
    EventsGateway,
    LiveSockets,
    CallsService,
    RoomPeopleService,
    { provide: APP_GUARD, useClass: SessionGuard },
    { provide: APP_FILTER, useClass: ProblemFilter },
  ],
})
export class AppModule {}
