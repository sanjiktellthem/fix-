import { AppProps } from 'next/app';
import Head from 'next/head';
import { ConfigProvider, Spin } from 'antd';
import ruRU from 'antd/lib/locale/ru_RU';
import posthog from 'posthog-js';
import apolloClient from '@/apollo/client';
import { GlobalConfigProvider } from '@/hooks/useGlobalConfig';
import { PostHogProvider } from 'posthog-js/react';
import { ApolloProvider } from '@apollo/client';
import { defaultIndicator } from '@/components/PageLoading';

import dayjs from 'dayjs';
import 'dayjs/locale/ru';

require('../styles/index.less');

Spin.setDefaultIndicator(defaultIndicator);

function App({ Component, pageProps }: AppProps) {
  const appTitle = process.env.NEXT_PUBLIC_APP_NAME || 'Дашборд';
  dayjs.locale('ru');
  return (
    <>
      <Head>
        <title>{appTitle}</title>
        <link rel="icon" href="/favicon.ico" />
      </Head>
      <ConfigProvider locale={ruRU}>
        <GlobalConfigProvider>
          <ApolloProvider client={apolloClient}>
            <PostHogProvider client={posthog}>
              <main className="app">
                <Component {...pageProps} />
              </main>
            </PostHogProvider>
          </ApolloProvider>
        </GlobalConfigProvider>
      </ConfigProvider>
    </>
  );
}

export default App;
