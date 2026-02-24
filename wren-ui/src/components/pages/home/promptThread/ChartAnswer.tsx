import clsx from 'clsx';
import dynamic from 'next/dynamic';
import styled from 'styled-components';
import { useEffect, useMemo, useState } from 'react';
import { Alert, Form, Button, Skeleton, Modal, message } from 'antd';
import { attachLoading } from '@/utils/helper';
import ReloadOutlined from '@ant-design/icons/ReloadOutlined';
import BasicProperties from '@/components/chart/properties/BasicProperties';
import DonutProperties from '@/components/chart/properties/DonutProperties';
import LineProperties from '@/components/chart/properties/LineProperties';
import StackedBarProperties from '@/components/chart/properties/StackedBarProperties';
import GroupedBarProperties from '@/components/chart/properties/GroupedBarProperties';
import { Props as AnswerResultProps } from '@/components/pages/home/promptThread/AnswerResult';
import { ChartTaskStatus, ChartType } from '@/apollo/client/graphql/__types__';
import { usePreviewDataMutation } from '@/apollo/client/graphql/home.generated';
import { isEmpty, isEqual } from 'lodash';
import {
  getChartSpecFieldTitleMap,
  getChartSpecOptionValues,
} from '@/components/chart/handler';
import { useCreateDashboardItemMutation } from '@/apollo/client/graphql/dashboard.generated';
import { DashboardItemType } from '@/apollo/server/repositories';
import usePromptThreadStore from './store';

const Chart = dynamic(() => import('@/components/chart'), {
  ssr: false,
});

const StyledSkeleton = styled(Skeleton)`
  padding: 16px;
  .ant-skeleton-paragraph {
    margin-bottom: 0;
  }
`;

const ChartWrapper = styled.div`
  position: relative;
  padding-top: 0;
  transition: padding-top 0.2s ease-out;
  &.isEditMode {
    padding-top: 72px;
  }
`;

const Toolbar = styled.div`
  display: flex;
  justify-content: space-between;
  align-items: center;
  background-color: var(--gray-3);
  padding: 8px 16px;
  position: absolute;
  top: -72px;
  left: 0;
  right: 0;
  transition: top 0.2s ease-out;
  &.isEditMode {
    top: 0;
  }
`;

// Dashboard-like layout for multi-chart rendering (4 компактных виджета в один ряд)
const DashboardGrid = styled.div`
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(260px, 1fr);
  gap: 14px;
  margin-top: 14px;
  overflow-x: auto;
  padding-bottom: 8px;

  scroll-snap-type: x proximity;
  & > * {
    scroll-snap-align: start;
  }

   (min-width: 1400px) {
    grid-auto-columns: minmax(240px, 1fr);
  }
`;

const DashboardCard = styled.div`
  background: #ffffff;
  border: 1px solid rgba(15, 23, 42, 0.08);
  border-radius: 14px;
  overflow: hidden;
  box-shadow: 0 10px 30px rgba(15, 23, 42, 0.06);
`;

const DashboardCardHeader = styled.div`
  padding: 10px 12px;
  background: rgba(15, 23, 42, 0.03);
  border-bottom: 1px solid rgba(15, 23, 42, 0.06);
  font-weight: 700;
  font-size: 14px;
  line-height: 18px;
`;

const DashboardCardBody = styled.div`
  padding: 10px 12px 12px;
`;

// -------------------------
// Fallback chart generation
// -------------------------
// When the LLM chart schema is empty/invalid, we still want to show something useful.
// We infer a reasonable vega-lite spec from the preview data (columns + values).
const isNumericType = (t?: string) => {
  const s = (t || '').toLowerCase();
  return (
    s.includes('int') ||
    s.includes('numeric') ||
    s.includes('decimal') ||
    s.includes('float') ||
    s.includes('double') ||
    s.includes('real')
  );
};

const isTemporalType = (t?: string) => {
  const s = (t || '').toLowerCase();
  return s.includes('date') || s.includes('time');
};

const buildFallbackVegaSpec = (
  columns: { name: string; type: string }[],
  values: Record<string, any>[],
) => {
  if (!columns?.length || !values) return null;

  const temporal = columns.find((c) => isTemporalType(c.type));
  const numeric = columns.find((c) => isNumericType(c.type));
  const categorical = columns.find(
    (c) => !isTemporalType(c.type) && !isNumericType(c.type),
  );

  // Line chart: time vs number
  if (temporal && numeric) {
    return {
      mark: { type: 'line', point: true },
      encoding: {
        x: { field: temporal.name, type: 'temporal', title: temporal.name },
        y: { field: numeric.name, type: 'quantitative', title: numeric.name },
      },
    };
  }

  // Bar chart: category vs number
  if (categorical && numeric) {
    return {
      mark: { type: 'bar' },
      encoding: {
        x: {
          field: categorical.name,
          type: 'nominal',
          sort: '-y',
          title: categorical.name,
        },
        y: { field: numeric.name, type: 'quantitative', title: numeric.name },
        tooltip: [
          { field: categorical.name, type: 'nominal' },
          { field: numeric.name, type: 'quantitative' },
        ],
      },
    };
  }

  // If only numeric columns -> histogram
  if (numeric) {
    return {
      mark: 'bar',
      encoding: {
        x: { field: numeric.name, type: 'quantitative', bin: true },
        y: { aggregate: 'count', type: 'quantitative', title: 'Количество' },
        tooltip: [
          { aggregate: 'count', type: 'quantitative', title: 'Количество' },
        ],
      },
    };
  }

  // If only categorical -> count by category
  if (categorical) {
    return {
      mark: 'bar',
      encoding: {
        x: {
          field: categorical.name,
          type: 'nominal',
          sort: '-y',
          title: categorical.name,
        },
        y: {
          aggregate: 'count',
          type: 'quantitative',
          title: 'Количество',
        },
      },
    };
  }

  return null;
};

const buildFallbackDashboard = (
  columns: { name: string; type: string }[],
  values: Record<string, any>[],
) => {
  const specs: { title: string; spec: any }[] = [];
  const temporal = columns.find((c) => isTemporalType(c.type));
  const numericCols = columns.filter((c) => isNumericType(c.type));
  const categorical = columns.find(
    (c) => !isTemporalType(c.type) && !isNumericType(c.type),
  );

  if (temporal && numericCols[0]) {
    specs.push({
      title: `Динамика: ${numericCols[0].name} по ${temporal.name}`,
      spec: {
        mark: { type: 'line', point: true },
        encoding: {
          x: { field: temporal.name, type: 'temporal' },
          y: { field: numericCols[0].name, type: 'quantitative' },
        },
      },
    });
  }

  if (categorical && numericCols[0]) {
    specs.push({
      title: `Сравнение: ${numericCols[0].name} по ${categorical.name}`,
      spec: {
        mark: 'bar',
        encoding: {
          x: { field: categorical.name, type: 'nominal', sort: '-y' },
          y: { field: numericCols[0].name, type: 'quantitative' },
        },
      },
    });
  }

  if (categorical && numericCols[0]) {
    specs.push({
      title: `Доля: ${numericCols[0].name} по ${categorical.name}`,
      spec: {
        mark: { type: 'arc', innerRadius: 50 },
        encoding: {
          theta: { field: numericCols[0].name, type: 'quantitative' },
          color: { field: categorical.name, type: 'nominal' },
        },
      },
    });
  }

  // if we still have nothing, add a single fallback
  if (specs.length === 0) {
    const single = buildFallbackVegaSpec(columns, values);
    if (single) specs.push({ title: 'График (авто)', spec: single });
  }

  return specs.slice(0, 3);
};

export const getIsChartFinished = (status: ChartTaskStatus) => {
  return [
    ChartTaskStatus.FINISHED,
    ChartTaskStatus.FAILED,
    ChartTaskStatus.STOPPED,
  ].includes(status);
};

const getDynamicProperties = (chartType: ChartType) => {
  const propertiesMap = {
    [ChartType.GROUPED_BAR]: GroupedBarProperties,
    [ChartType.STACKED_BAR]: StackedBarProperties,
    [ChartType.LINE]: LineProperties,
    [ChartType.MULTI_LINE]: LineProperties,
    [ChartType.PIE]: DonutProperties,
  };
  return propertiesMap[chartType] || BasicProperties;
};

export default function ChartAnswer(props: AnswerResultProps) {
  const { onGenerateChartAnswer, onAdjustChartAnswer } = usePromptThreadStore();
  const { threadResponse } = props;
  const [regenerating, setRegenerating] = useState(false);
  const [isEditMode, setIsEditMode] = useState(false);
  const [newValues, setNewValues] = useState(null);

  const [form] = Form.useForm();
  const chartType = Form.useWatch('chartType', form);
  const { chartDetail } = threadResponse;
  const { error, status, adjustment } = chartDetail || {};

  const multiCharts = useMemo(() => {
    const schema: any = chartDetail?.chartSchema as any;
    if (schema && typeof schema === 'object' && Array.isArray(schema.charts)) {
      return schema.charts as any[];
    }
    return null;
  }, [chartDetail]);
  const isMultiChart = !!multiCharts;

  const [previewData, previewDataResult] = usePreviewDataMutation({
    onError: (error) => console.error(error),
  });

  const [createDashboardItem] = useCreateDashboardItemMutation({
    onError: (error) => console.error(error),
    onCompleted: () => {
      message.success('График закреплён на дэшборде.');
    },
  });

  // initial trigger when render
  useEffect(() => {
    previewData({
      variables: { where: { responseId: threadResponse.id } },
    });
  }, []);

  const chartSpec = useMemo(() => {
    if (
      !chartDetail?.chartSchema ||
      (getIsChartFinished(status) && isEmpty(chartDetail?.chartSchema))
    )
      return null;
    // In multi-chart mode, chartDetail.chartSchema is a container payload.
    if (isMultiChart) return null;
    return chartDetail.chartSchema;
  }, [chartDetail, isMultiChart, status]);

  const chartOptionValues = useMemo(() => {
    return getChartSpecOptionValues(chartDetail);
  }, [chartDetail]);

  const chartSpecFieldTitleMap = useMemo(() => {
    return getChartSpecFieldTitleMap(chartSpec?.encoding);
  }, [chartSpec]);

  useEffect(() => {
    form.setFieldsValue(chartOptionValues);
  }, [chartOptionValues]);

  const isAdjusted = useMemo(() => {
    return newValues !== null && !isEqual(chartOptionValues, newValues);
  }, [chartOptionValues, newValues]);

  const dataValues = useMemo(() => {
    const { data, columns } = previewDataResult.data?.previewData || {};
    return (data || []).map((val) => {
      return (columns || []).reduce((acc, col, index) => {
        acc[col.name] = val[index];
        return acc;
      }, {});
    });
  }, [previewDataResult.data]);

  const dataColumns = useMemo(() => {
    const { columns } = previewDataResult.data?.previewData || {};
    return columns || [];
  }, [previewDataResult.data]);

  const fallbackSpec = useMemo(() => {
    return buildFallbackVegaSpec(dataColumns, dataValues);
  }, [dataColumns, dataValues]);

  const fallbackDashboard = useMemo(() => {
    return buildFallbackDashboard(dataColumns, dataValues);
  }, [dataColumns, dataValues]);

  // For multi-chart, we want to show partial results as they arrive.
  const loading = isMultiChart
    ? previewDataResult.loading || regenerating
    : previewDataResult.loading || !getIsChartFinished(status) || regenerating;

  const DynamicProperties = getDynamicProperties(chartType as ChartType);

  const onFormChange = () => {
    setNewValues(form.getFieldsValue());
  };

  const onRegenerate = () => {
    attachLoading(onGenerateChartAnswer, setRegenerating)(threadResponse.id);
    onResetState();
  };

  const onResetState = () => {
    setIsEditMode(false);
    setNewValues(null);
    form.resetFields();
  };

  const onReload = () => {
    Modal.confirm({
      title: 'Перегенерировать график?',
      onOk: onRegenerate,
    });
  };

  const onEdit = () => {
    setIsEditMode(!isEditMode);
  };

  const onPin = () => {
    Modal.confirm({
      title: 'Закрепить график на дэшборде?',
      okText: 'Сохранить',
      onOk: async () =>
        await createDashboardItem({
          variables: {
            data: {
              // DashboardItemType is compatible with ChartType
              itemType: chartType as unknown as DashboardItemType,
              responseId: threadResponse.id,
            },
          },
        }),
    });
  };

  const onResetAdjustment = () => {
    setNewValues(null);
    form.resetFields();
  };

  const onAdjustChart = async () => {
    attachLoading(onAdjustChartAnswer, setRegenerating)(
      threadResponse.id,
      form.getFieldsValue(),
    );
    onResetState();
  };

  const regenerateBtn = (
    <div className="text-center mt-4">
      <Button icon={<ReloadOutlined />} onClick={onReload}>
        Перегенерировать
      </Button>
    </div>
  );

  if (error) {
    return (
      <div className="p-6">
        <Alert
          message={error.shortMessage}
          description={error.message}
          type="error"
          showIcon
        />
        {regenerateBtn}
      </div>
    );
  }

  const chartRegenerateBtn = adjustment ? regenerateBtn : null;

  // ---- Multi chart rendering ----
  if (isMultiChart) {
    const charts = multiCharts || [];
    const getTitle = (c: any, i: number) => {
      const raw = (c?.title || c?.request || '').toString();
      const firstLine = raw.split(/\r?\n/)[0]?.trim();
      return firstLine ? `График ${i + 1}: ${firstLine}` : `График ${i + 1}`;
    };

    // A compact height works better for dashboard layout.
    // Allow the cards to control width; the chart will stretch to 100%.
    const cardChartHeight = charts.length <= 2 ? 260 : 220;

    // If the model returned an empty dashboard payload, fall back to an auto-dashboard.
    if (charts.length === 0 && fallbackDashboard.length > 0) {
      const cardChartHeight = fallbackDashboard.length <= 2 ? 260 : 220;
      return (
        <StyledSkeleton
          active
          loading={loading}
          paragraph={{ rows: 4 }}
          title={false}
        >
          <div className="text-md gray-10 p-6">
            <Alert
              type="info"
              showIcon
              message="Не удалось построить дэшборд по ответу модели — показан авто-дашборд по данным."
              className="mb-4"
            />
            <DashboardGrid>
              {fallbackDashboard.map((c, i) => (
                <DashboardCard key={i}>
                  <DashboardCardHeader>{c.title}</DashboardCardHeader>
                  <DashboardCardBody>
                    <ChartWrapper className="pb-2 overflow-hidden">
                      <Chart
                        width="100%"
                        height={cardChartHeight}
                        spec={c.spec}
                        values={dataValues}
                        hideActions
                      />
                    </ChartWrapper>
                  </DashboardCardBody>
                </DashboardCard>
              ))}
            </DashboardGrid>
            {regenerateBtn}
          </div>
        </StyledSkeleton>
      );
    }

    return (
      <StyledSkeleton
        active
        loading={loading}
        paragraph={{ rows: 4 }}
        title={false}
      >
        <div className="text-md gray-10 p-6">
          <DashboardGrid>
            {charts.map((c: any, i: number) => {
              const itemStatus = c?.status as ChartTaskStatus;
              const itemError = c?.error;
              const itemSpec = c?.chartSchema;
              const itemFinished = itemStatus
                ? getIsChartFinished(itemStatus)
                : false;
              const itemLoading = !itemSpec && !itemError && !itemFinished;

              return (
                <DashboardCard key={c?.queryId || i}>
                  <DashboardCardHeader>{getTitle(c, i)}</DashboardCardHeader>
                  <DashboardCardBody>
                    {itemError ? (
                      <Alert
                        message={itemError.shortMessage || 'Ошибка построения графика'}
                        description={itemError.message}
                        type="error"
                        showIcon
                      />
                    ) : itemSpec || fallbackSpec ? (
                      <ChartWrapper className="pb-2 overflow-hidden">
                        <Chart
                          width="100%"
                          height={cardChartHeight}
                          spec={itemSpec || fallbackSpec}
                          values={dataValues}
                          hideActions
                        />
                      </ChartWrapper>
                    ) : itemLoading ? (
                      <StyledSkeleton
                        active
                        loading
                        paragraph={{ rows: 4 }}
                        title={false}
                      />
                    ) : (
                      <Alert
                        message="График недоступен"
                        type="info"
                        showIcon
                      />
                    )}

                    {/* Intentionally hide LLM narrative/description for charts.
                        The UI should focus on the chart output itself. */}
                  </DashboardCardBody>
                </DashboardCard>
              );
            })}
          </DashboardGrid>
          {regenerateBtn}
        </div>
      </StyledSkeleton>
    );
  }

  return (
    <StyledSkeleton
      active
      loading={loading}
      paragraph={{ rows: 4 }}
      title={false}
    >
      <div className="text-md gray-10 p-6">
        {chartSpec ? (
          <ChartWrapper
            className={clsx(
              'border border-gray-4 rounded mt-4 pb-3 overflow-hidden',
              { isEditMode: isEditMode },
            )}
          >
            <Toolbar className={clsx({ isEditMode: isEditMode })}>
              <Form
                size="small"
                style={{ width: '100%' }}
                form={form}
                initialValues={chartOptionValues}
                onFieldsChange={onFormChange}
              >
                <div className="d-flex justify-content-between align-center">
                  <div className="flex-grow-1">
                    <DynamicProperties
                      columns={dataColumns}
                      titleMap={chartSpecFieldTitleMap}
                    />
                  </div>
                  {isAdjusted && (
                    <div className="d-flex flex-column">
                      <Button className="ml-4 mb-2" onClick={onResetAdjustment}>
                        Сброс
                      </Button>
                      <Button
                        className="ml-4"
                        type="primary"
                        onClick={onAdjustChart}
                      >
                        Применить
                      </Button>
                    </div>
                  )}
                </div>
              </Form>
            </Toolbar>
            <Chart
              width={700}
              spec={chartSpec}
              values={dataValues}
              onEdit={onEdit}
              onReload={onReload}
              onPin={onPin}
            />
          </ChartWrapper>
        ) : fallbackDashboard.length > 1 ? (
          <div>
            <Alert
              type="info"
              showIcon
              message="Не удалось получить схему графика от модели — показан авто-дашборд по данным."
              className="mb-4"
            />
            <DashboardGrid>
              {fallbackDashboard.map((c, i) => (
                <DashboardCard key={i}>
                  <DashboardCardHeader>{c.title}</DashboardCardHeader>
                  <DashboardCardBody>
                    <ChartWrapper className="pb-2 overflow-hidden">
                      <Chart
                        width="100%"
                        height={fallbackDashboard.length <= 2 ? 260 : 220}
                        spec={c.spec}
                        values={dataValues}
                        hideActions
                      />
                    </ChartWrapper>
                  </DashboardCardBody>
                </DashboardCard>
              ))}
            </DashboardGrid>
            {regenerateBtn}
          </div>
        ) : fallbackSpec ? (
          <div>
            <Alert
              type="info"
              showIcon
              message="Не удалось получить схему графика от модели — показан авто-график по данным."
              className="mb-4"
            />
            <ChartWrapper className="border border-gray-4 rounded mt-4 pb-3 overflow-hidden">
              <Chart width={700} spec={fallbackSpec} values={dataValues} onReload={onReload} />
            </ChartWrapper>
            {regenerateBtn}
          </div>
        ) : (
          chartRegenerateBtn
        )}
      </div>
    </StyledSkeleton>
  );
}
