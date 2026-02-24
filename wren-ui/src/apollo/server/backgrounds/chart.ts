import { ChartStatus } from '@server/models/adaptor';
import { IWrenAIAdaptor } from '@server/adaptors/wrenAIAdaptor';
import {
  IThreadResponseRepository,
  ThreadResponse,
} from '@server/repositories';
import { getLogger } from '@server/utils/logger';
import {
  PostHogTelemetry,
  TelemetryEvent,
  WrenService,
} from '@server/telemetry/telemetry';

const logger = getLogger('ChartBackgroundTracker');
logger.level = 'debug';

const isFinalized = (status: ChartStatus) => {
  return (
    status === ChartStatus.FINISHED ||
    status === ChartStatus.FAILED ||
    status === ChartStatus.STOPPED
  );
};

const isMultiChartPayload = (chartSchema: any): boolean => {
  return (
    !!chartSchema &&
    typeof chartSchema === 'object' &&
    Array.isArray((chartSchema as any).charts)
  );
};

export class ChartBackgroundTracker {
  private tasks: Record<number, ThreadResponse> = {};
  private intervalTime: number;
  private wrenAIAdaptor: IWrenAIAdaptor;
  private threadResponseRepository: IThreadResponseRepository;
  private runningJobs = new Set();
  private telemetry: PostHogTelemetry;

  constructor({
    telemetry,
    wrenAIAdaptor,
    threadResponseRepository,
  }: {
    telemetry: PostHogTelemetry;
    wrenAIAdaptor: IWrenAIAdaptor;
    threadResponseRepository: IThreadResponseRepository;
  }) {
    this.telemetry = telemetry;
    this.wrenAIAdaptor = wrenAIAdaptor;
    this.threadResponseRepository = threadResponseRepository;
    this.intervalTime = 1000;
    this.start();
  }

  private start() {
    logger.info('Chart background tracker started');
    setInterval(() => {
      const jobs = Object.values(this.tasks).map(
        (threadResponse) => async () => {
          // check if same job is running
          if (this.runningJobs.has(threadResponse.id)) {
            return;
          }

          // mark the job as running
          this.runningJobs.add(threadResponse.id);

          // get the chart detail
          const chartDetail = threadResponse.chartDetail;

          // ---- Multi-chart support ----
          // chartDetail.chartSchema can be a JSON payload: { charts: [...] }
          // Each item contains its own queryId/status/chartSchema.
          if (isMultiChartPayload(chartDetail?.chartSchema)) {
            const schema = chartDetail.chartSchema as any;
            const charts: any[] = schema.charts || [];

            const updatedCharts = await Promise.all(
              charts.map(async (c) => {
                if (!c?.queryId) return c;
                if (isFinalized(c.status as ChartStatus)) return c;

                const result = await this.wrenAIAdaptor.getChartResult(c.queryId);
                return {
                  ...c,
                  status: result?.status,
                  error: result?.error,
                  description: result?.response?.reasoning,
                  chartType: result?.response?.chartType?.toUpperCase() || null,
                  chartSchema: result?.response?.chartSchema,
                };
              }),
            );

            const anyStarted = updatedCharts.some((c) => !!c?.queryId);
            const allFinalized = updatedCharts.every(
              (c) => !c?.queryId || isFinalized(c.status as ChartStatus),
            );

            let overallStatus: ChartStatus;
            if (!anyStarted) {
              overallStatus = ChartStatus.FAILED;
            } else if (allFinalized) {
              const allSucceeded = updatedCharts
                .filter((c) => !!c?.queryId)
                .every((c) => c.status === ChartStatus.FINISHED);
              overallStatus = allSucceeded ? ChartStatus.FINISHED : ChartStatus.FAILED;
            } else if (
              updatedCharts.some((c) => c?.status === ChartStatus.GENERATING)
            ) {
              overallStatus = ChartStatus.GENERATING;
            } else {
              overallStatus = ChartStatus.FETCHING;
            }

            const updatedChartDetail = {
              ...chartDetail,
              status: overallStatus,
              chartSchema: { ...schema, charts: updatedCharts },
            };

            const updatedThreadResponse =
              await this.threadResponseRepository.updateOne(threadResponse.id, {
                chartDetail: updatedChartDetail,
              });

            // Keep the in-memory task fresh
            this.tasks[threadResponse.id] = updatedThreadResponse;

            if (allFinalized) {
              const eventProperties = {
                question: threadResponse.question,
                error: updatedCharts.find((c) => c?.status !== ChartStatus.FINISHED)?.error,
              };
              if (overallStatus === ChartStatus.FINISHED) {
                this.telemetry.sendEvent(
                  TelemetryEvent.HOME_ANSWER_CHART,
                  eventProperties,
                );
              } else {
                this.telemetry.sendEvent(
                  TelemetryEvent.HOME_ANSWER_CHART,
                  eventProperties,
                  WrenService.AI,
                  false,
                );
              }
              delete this.tasks[threadResponse.id];
            }

            this.runningJobs.delete(threadResponse.id);
            return;
          }

          // get the latest result from AI service
          const result = await this.wrenAIAdaptor.getChartResult(
            chartDetail.queryId,
          );

          // check if status change
          if (chartDetail.status === result.status) {
            // mark the job as finished
            logger.debug(
              `Job ${threadResponse.id} chart status not changed, finished`,
            );
            this.runningJobs.delete(threadResponse.id);
            return;
          }

          // update database
          const updatedChartDetail = {
            queryId: chartDetail.queryId,
            status: result?.status,
            error: result?.error,
            description: result?.response?.reasoning,
            chartType: result?.response?.chartType?.toUpperCase() || null,
            chartSchema: result?.response?.chartSchema,
          };
          logger.debug(
            `Job ${threadResponse.id} chart status changed, updating`,
          );
          const updatedThreadResponse =
            await this.threadResponseRepository.updateOne(threadResponse.id, {
              chartDetail: updatedChartDetail,
            });

          // Keep the in-memory task fresh
          this.tasks[threadResponse.id] = updatedThreadResponse;

          // remove the task from tracker if it is finalized
          if (isFinalized(result.status)) {
            const eventProperties = {
              question: threadResponse.question,
              error: result.error,
            };
            if (result.status === ChartStatus.FINISHED) {
              this.telemetry.sendEvent(
                TelemetryEvent.HOME_ANSWER_CHART,
                eventProperties,
              );
            } else {
              this.telemetry.sendEvent(
                TelemetryEvent.HOME_ANSWER_CHART,
                eventProperties,
                WrenService.AI,
                false,
              );
            }
            logger.debug(
              `Job ${threadResponse.id} chart is finalized, removing`,
            );
            delete this.tasks[threadResponse.id];
          }

          // mark the job as finished
          this.runningJobs.delete(threadResponse.id);
        },
      );

      // run the jobs
      Promise.allSettled(jobs.map((job) => job())).then((results) => {
        // show reason of rejection
        results.forEach((result, index) => {
          if (result.status === 'rejected') {
            logger.error(`Job ${index} failed: ${result.reason}`);
          }
        });
      });
    }, this.intervalTime);
  }

  public addTask(threadResponse: ThreadResponse) {
    this.tasks[threadResponse.id] = threadResponse;
  }

  public getTasks() {
    return this.tasks;
  }
}

export class ChartAdjustmentBackgroundTracker {
  private tasks: Record<number, ThreadResponse> = {};
  private intervalTime: number;
  private wrenAIAdaptor: IWrenAIAdaptor;
  private threadResponseRepository: IThreadResponseRepository;
  private runningJobs = new Set();
  private telemetry: PostHogTelemetry;

  constructor({
    telemetry,
    wrenAIAdaptor,
    threadResponseRepository,
  }: {
    telemetry: PostHogTelemetry;
    wrenAIAdaptor: IWrenAIAdaptor;
    threadResponseRepository: IThreadResponseRepository;
  }) {
    this.telemetry = telemetry;
    this.wrenAIAdaptor = wrenAIAdaptor;
    this.threadResponseRepository = threadResponseRepository;
    this.intervalTime = 1000;
    this.start();
  }

  private start() {
    logger.info('Chart adjustment background tracker started');
    setInterval(() => {
      const jobs = Object.values(this.tasks).map(
        (threadResponse) => async () => {
          // check if same job is running
          if (this.runningJobs.has(threadResponse.id)) {
            return;
          }

          // mark the job as running
          this.runningJobs.add(threadResponse.id);

          // get the chart detail
          const chartDetail = threadResponse.chartDetail;

          // get the latest result from AI service
          const result = await this.wrenAIAdaptor.getChartAdjustmentResult(
            chartDetail.queryId,
          );

          // check if status change
          if (chartDetail.status === result.status) {
            // mark the job as finished
            logger.debug(
              `Job ${threadResponse.id} chart status not changed, finished`,
            );
            this.runningJobs.delete(threadResponse.id);
            return;
          }

          // update database
          const updatedChartDetail = {
            queryId: chartDetail.queryId,
            status: result?.status,
            error: result?.error,
            description: result?.response?.reasoning,
            chartType: result?.response?.chartType?.toUpperCase() || null,
            chartSchema: result?.response?.chartSchema,
            adjustment: true,
          };
          logger.debug(
            `Job ${threadResponse.id} chart status changed, updating`,
          );
          const updatedThreadResponse =
            await this.threadResponseRepository.updateOne(threadResponse.id, {
              chartDetail: updatedChartDetail,
            });

          // Keep the in-memory task fresh
          this.tasks[threadResponse.id] = updatedThreadResponse;

          // remove the task from tracker if it is finalized
          if (isFinalized(result.status)) {
            const eventProperties = {
              question: threadResponse.question,
              error: result.error,
            };
            if (result.status === ChartStatus.FINISHED) {
              this.telemetry.sendEvent(
                TelemetryEvent.HOME_ANSWER_ADJUST_CHART,
                eventProperties,
              );
            } else {
              this.telemetry.sendEvent(
                TelemetryEvent.HOME_ANSWER_ADJUST_CHART,
                eventProperties,
                WrenService.AI,
                false,
              );
            }
            logger.debug(
              `Job ${threadResponse.id} chart is finalized, removing`,
            );
            delete this.tasks[threadResponse.id];
          }

          // mark the job as finished
          this.runningJobs.delete(threadResponse.id);
        },
      );

      // run the jobs
      Promise.allSettled(jobs.map((job) => job())).then((results) => {
        // show reason of rejection
        results.forEach((result, index) => {
          if (result.status === 'rejected') {
            logger.error(`Job ${index} failed: ${result.reason}`);
          }
        });
      });
    }, this.intervalTime);
  }

  public addTask(threadResponse: ThreadResponse) {
    this.tasks[threadResponse.id] = threadResponse;
  }

  public getTasks() {
    return this.tasks;
  }
}
