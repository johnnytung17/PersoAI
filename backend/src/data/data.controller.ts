import { Body, Controller, Delete, Get, HttpCode, Param, ParseIntPipe, Post, Put, Query, Res } from '@nestjs/common';
import type { Response } from 'express';
import { AnyRole, CurrentUser } from '../auth/auth.guard';
import { PlanGeneratorService } from '../plan/plan-generator.service';
import { profileIssues } from '../profile/profile-checks';
import { ProfileExtractService } from '../profile/profile-extract.service';
import { ReportService } from '../report/report.service';
import { DataService } from './data.service';

@Controller()
export class DataController {
  constructor(
    private readonly data: DataService,
    private readonly extractor: ProfileExtractService,
    private readonly planGenerator: PlanGeneratorService,
    private readonly reports: ReportService,
  ) {}

  @Get('today')
  today(@CurrentUser() uid: string, @Query('course') course?: string, @Query('task') task?: string) {
    return this.data.today(uid, course, /^\d{1,9}$/.test(task ?? '') ? Number(task) : undefined);
  }

  @Post('logs')
  addLog(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.data.addLog(uid, body);
  }

  @Get('plan/current')
  currentPlan(@CurrentUser() uid: string, @Query('course') course?: string) {
    return this.data.currentPlan(uid, course);
  }

  // First (or a new) draft of this week's plan, written by Claude from the active roadmap and checked by the plan rules.
  @Post('plan/generate')
  @HttpCode(200)
  generatePlan(@CurrentUser() uid: string, @Query('course') course?: string, @Query('week') week?: string) {
    return this.planGenerator.generate(uid, course, week);
  }

  // What the week still has for this course, and adding minutes to that week only.
  @Get('plan/budget')
  planBudget(@CurrentUser() uid: string, @Query('course') course?: string, @Query('week') week?: string) {
    return this.planGenerator.budgetInfo(uid, course, week);
  }

  @Post('plan/budget')
  @HttpCode(200)
  addPlanBudget(@CurrentUser() uid: string, @Body() body: { extra?: unknown }, @Query('course') course?: string, @Query('week') week?: string) {
    return this.planGenerator.addBudget(uid, body?.extra, course, week);
  }

  // Moves this week's open tasks into the student's free hours (no LLM); the result is a draft to confirm.
  @Post('plan/reschedule')
  @HttpCode(200)
  reschedule(@CurrentUser() uid: string, @Query('course') course?: string) {
    return this.data.reschedule(uid, course);
  }

  // Plans of the weeks after the current one (drafts and confirmed), for the multi-week calendar.
  @Get('plan/weeks')
  planWeeks(@CurrentUser() uid: string, @Query('course') course?: string) {
    return this.data.planWeeks(uid, course);
  }

  @Post('plan/drafts')
  newDraft(@CurrentUser() uid: string) {
    return this.data.newDraft(uid);
  }

  @Post('plan/:id/confirm')
  @HttpCode(200)
  confirm(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number) {
    return this.data.confirmPlan(uid, id);
  }

  @Put('tasks/:id')
  updateTask(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>) {
    return this.data.updateTask(uid, id, body);
  }

  // Courses: built-in ones plus the ones this student added. Goals, documents and reports take ?course=<id> (default: csdl).
  @Get('courses')
  courses(@CurrentUser() uid: string) {
    return this.data.courses(uid);
  }

  @Post('courses')
  addCourse(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.data.addCourse(uid, body);
  }

  // Deletes the courses with everything the student has in them; one id in the list for a single course.
  @Post('courses/delete')
  @HttpCode(200)
  deleteCourses(@CurrentUser() uid: string, @Body() body: { ids?: unknown }) {
    return this.data.deleteCourses(uid, body?.ids);
  }

  @Delete('courses/:id')
  deleteCourse(@CurrentUser() uid: string, @Param('id') id: string) {
    return this.data.deleteCourses(uid, [id]);
  }

  @Get('goals')
  goals(@CurrentUser() uid: string, @Query('course') course?: string) {
    return this.data.goals(uid, course);
  }

  // The student's goal from the survey ("Mục tiêu học kỳ"), offered as a ready-made goal for a course that has none yet.
  @Get('goals/suggestion')
  goalSuggestion(@CurrentUser() uid: string, @Query('course') course?: string) {
    return this.data.goalSuggestion(uid, course);
  }

  @Put('goals/:id')
  updateGoal(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number, @Body() body: Record<string, unknown>) {
    return this.data.updateGoal(uid, id, body);
  }

  @Delete('goals/:id')
  deleteGoal(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number) {
    return this.data.deleteGoal(uid, id);
  }

  @Post('goals')
  addGoal(@CurrentUser() uid: string, @Body() body: Record<string, unknown>, @Query('course') course?: string) {
    return this.data.addGoal(uid, body, course);
  }

  @Get('documents')
  documents(@CurrentUser() uid: string, @Query('course') course?: string) {
    return this.data.documents(uid, course);
  }

  // Study Corner: page images of a PDF the student owns (rendered by ai-service).
  @Get('documents/:id/pages')
  documentPages(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number) {
    return this.data.documentPages(uid, id);
  }

  @Get('documents/:id/page/:n')
  async documentPage(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number, @Param('n', ParseIntPipe) n: number, @Query('width') width: string | undefined, @Res() res: Response) {
    const png = await this.data.documentPage(uid, id, n, Number(width) || 1100);
    res.set({ 'Content-Type': 'image/png', 'Cache-Control': 'private, max-age=3600' }).send(png);
  }

  // Text the model copied from scanned pages: the student checks it against the page and corrects it.
  @Get('documents/:id/text')
  documentText(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number) {
    return this.data.documentText(uid, id);
  }

  @Put('documents/:id/text/:n')
  saveDocumentText(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number, @Param('n', ParseIntPipe) n: number, @Body() body: Record<string, unknown>) {
    return this.data.saveDocumentText(uid, id, n, body);
  }

  @Post('documents')
  addDocument(@CurrentUser() uid: string, @Body() body: Record<string, unknown>, @Query('course') course?: string) {
    return this.data.addDocument(uid, body, course);
  }

  @Delete('documents/:id')
  deleteDocument(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number) {
    return this.data.deleteDocument(uid, id);
  }

  @Get('reports')
  reportWeeks(@CurrentUser() uid: string) {
    return this.data.reportWeeks(uid);
  }

  @Get('reports/:start')
  report(@CurrentUser() uid: string, @Param('start') start: string, @Query('course') course?: string) {
    return this.reports.read(uid, start, course);
  }

  @Post('reports/:start/generate')
  @HttpCode(200)
  generate(@CurrentUser() uid: string, @Param('start') start: string, @Query('course') course?: string) {
    return this.reports.generate(uid, start, course);
  }

  @Post('suggestions/:id/decision')
  @HttpCode(200)
  decide(@CurrentUser() uid: string, @Param('id', ParseIntPipe) id: number, @Body() body: { decision?: unknown }) {
    return this.data.decideSuggestion(uid, id, body?.decision);
  }

  @Get('profile')
  profile(@CurrentUser() uid: string) {
    return this.data.profile(uid);
  }

  // Survey step 1: the narrative goes to Claude, which returns the 12 fields. Nothing is saved until the user confirms (POST /profile).
  @Post('profile/extract')
  @HttpCode(200)
  extractProfile(@CurrentUser() uid: string, @Body() body: { text?: unknown }) {
    return this.extractor.extract(uid, body?.text);
  }

  // ONB-02, ONB-06: type/range errors and contradictions of the values on screen (nothing is saved).
  @Post('profile/check')
  @HttpCode(200)
  checkProfile(@Body() body: { fields?: unknown }) {
    const fields = Array.isArray(body?.fields) ? (body.fields as { key?: unknown; value?: unknown }[]) : [];
    const values = Object.fromEntries(fields.filter((f) => typeof f?.key === 'string').map((f) => [f.key as string, typeof f.value === 'string' ? f.value : null]));
    return { issues: profileIssues(values) };
  }

  // The 4 "Get started" steps, computed from the database so the screens do not rely on what the browser remembers.
  @AnyRole() // asked for on every page load, before the role is known
  @Get('setup')
  setup(@CurrentUser() uid: string) {
    return this.data.setup(uid);
  }

  @Post('profile')
  saveProfile(@CurrentUser() uid: string, @Body() body: Record<string, unknown>) {
    return this.data.saveProfile(uid, body);
  }
}
