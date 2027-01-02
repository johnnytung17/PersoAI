import { Module } from '@nestjs/common';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { TranslateInterceptor } from './i18n/translate.interceptor';
import { TranslateService } from './i18n/translate.service';
import { AccountController } from './account/account.controller';
import { AccountService } from './account/account.service';
import { AuthController } from './auth/auth.controller';
import { AccessGuard } from './auth/auth.guard';
import { AuthService } from './auth/auth.service';
import { GoogleAuthController } from './auth/google.controller';
import { GoogleAuthService } from './auth/google.service';
import { PasswordResetService } from './auth/password-reset.service';
import { HealthController } from './health.controller';
import { QaController } from './qa/qa.controller';
import { QaService } from './qa/qa.service';
import { PlanController } from './plan/plan.controller';
import { PlanGeneratorService } from './plan/plan-generator.service';
import { PlanValidatorService } from './plan/plan-validator.service';
import { BadInputFilter } from './common/bad-input.filter';
import { JobsController, LongRequestInterceptor } from './common/long-request';
import { BackupService } from './db/backup.service';
import { DbService } from './db/db.service';
import { DataController } from './data/data.controller';
import { DataService } from './data/data.service';
import { SharedDocsService } from './data/shared-docs.service';
import { LessonController } from './lessons/lesson.controller';
import { LessonService } from './lessons/lesson.service';
import { AiQuotaService } from './llm/ai-quota.service';
import { LlmClient } from './llm/llm-client.service';
import { ProfileExtractService } from './profile/profile-extract.service';
import { RoadmapController } from './roadmap/roadmap.controller';
import { RoadmapService } from './roadmap/roadmap.service';
import { CodeController } from './practice/code.controller';
import { CodeRunnerService } from './practice/code-runner.service';
import { CodeService } from './practice/code.service';
import { PracticeController } from './practice/practice.controller';
import { QuizController } from './quiz/quiz.controller';
import { QuizService } from './quiz/quiz.service';
import { PracticeService } from './practice/practice.service';
import { SandboxService } from './practice/sandbox.service';
import { InsightsController } from './insights/insights.controller';
import { InsightsService } from './insights/insights.service';
import { ChatController } from './chat/chat.controller';
import { ChatService } from './chat/chat.service';
import { MentorController } from './mentor/mentor.controller';
import { MentorService } from './mentor/mentor.service';
import { EmailVerifyService } from './reminders/email-verify.service';
import { MailerService } from './reminders/mailer.service';
import { QuickActionsController } from './reminders/quick-actions.controller';
import { QuickActionsService } from './reminders/quick-actions.service';
import { QuickLinksService } from './reminders/quick-links.service';
import { RemindersController } from './reminders/reminders.controller';
import { RemindersService } from './reminders/reminders.service';
import { ReportService } from './report/report.service';
import { CoachService } from './schedule/coach.service';
import { ScheduleController } from './schedule/schedule.controller';
import { ScheduleService } from './schedule/schedule.service';
import { StudyController } from './study/study.controller';
import { StudyService } from './study/study.service';
import { StreakController } from './streak/streak.controller';
import { StreakService } from './streak/streak.service';
import { AchievementsController } from './streak/achievements.controller';
import { AchievementsService } from './streak/achievements.service';
import { TeachController } from './study/teach.controller';
import { TeachService } from './study/teach.service';

@Module({
  controllers: [
    HealthController,
    AuthController,
    GoogleAuthController,
    AccountController,
    QaController,
    PlanController,
    DataController,
    RoadmapController,
    PracticeController,
    CodeController,
    QuizController,
    InsightsController,
    MentorController,
    ChatController,
    RemindersController,
    QuickActionsController,
    StudyController,
    ScheduleController,
    StreakController,
    AchievementsController,
    TeachController,
    LessonController,
    JobsController,
  ],
  providers: [
    { provide: APP_FILTER, useClass: BadInputFilter },
    { provide: APP_GUARD, useClass: AccessGuard },
    TranslateService,
    { provide: APP_INTERCEPTOR, useClass: LongRequestInterceptor }, // first = outermost: the stored result is the finished one
    { provide: APP_INTERCEPTOR, useClass: TranslateInterceptor },
    AuthService,
    GoogleAuthService,
    AccountService,
    PasswordResetService,
    DbService,
    QaService,
    PlanValidatorService,
    DataService,
    SharedDocsService,
    AiQuotaService,
    LlmClient,
    ProfileExtractService,
    RoadmapService,
    PlanGeneratorService,
    SandboxService,
    PracticeService,
    CodeRunnerService,
    CodeService,
    QuizService,
    InsightsService,
    MailerService,
    EmailVerifyService,
    QuickLinksService,
    QuickActionsService,
    RemindersService,
    MentorService,
    ChatService,
    ReportService,
    StudyService,
    ScheduleService,
    CoachService,
    StreakService,
    AchievementsService,
    TeachService,
    LessonService,
    BackupService,
  ],
})
export class AppModule {}
