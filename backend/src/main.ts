import { Logger, ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { SwaggerModule, DocumentBuilder } from '@nestjs/swagger';
import { RequestHandler } from 'express';
import { AppModule } from './app.module';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create(AppModule);
  app.enableShutdownHooks();
  const cookieParserMiddleware = require('cookie-parser') as () => RequestHandler;
  const helmetMiddleware = require('helmet') as () => RequestHandler;
  app.use(helmetMiddleware());
  app.use(cookieParserMiddleware());
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
    }),
  );

  app.enableCors({
    origin: (process.env.CORS_ORIGIN ?? 'http://localhost:4200')
      .split(',')
      .map((origin) => origin.trim()),
    credentials: true,
  });

  const config = new DocumentBuilder()
    .setTitle('AI Creator API')
    .setDescription('Private AI YouTube content production platform')
    .setVersion('1.0')
    .addCookieAuth('ai_creator_session')
    .build();
  const document = SwaggerModule.createDocument(app, config);
  SwaggerModule.setup('api/docs', app, document);

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, '0.0.0.0');
  Logger.log(`AI Creator API listening on port ${port}`, 'Bootstrap');
}

void bootstrap();
