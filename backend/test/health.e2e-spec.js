"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
const common_1 = require("@nestjs/common");
const testing_1 = require("@nestjs/testing");
const request = require("supertest");
const health_controller_1 = require("../src/health/health.controller");
const health_service_1 = require("../src/health/health.service");
const prisma_service_1 = require("../src/prisma/prisma.service");
const redis_service_1 = require("../src/redis/redis.service");
describe('Health (e2e)', () => {
    let app;
    beforeAll(async () => {
        const moduleRef = await testing_1.Test.createTestingModule({
            controllers: [health_controller_1.HealthController],
            providers: [
                health_service_1.HealthService,
                { provide: prisma_service_1.PrismaService, useValue: { isHealthy: async () => true } },
                { provide: redis_service_1.RedisService, useValue: { isHealthy: async () => true } },
            ],
        }).compile();
        app = moduleRef.createNestApplication();
        app.setGlobalPrefix('api/v1');
        app.useGlobalPipes(new common_1.ValidationPipe());
        await app.init();
    });
    afterAll(async () => {
        await app.close();
    });
    it('/api/v1/health (GET)', async () => {
        const response = await request(app.getHttpServer()).get('/api/v1/health');
        expect(response.status).toBe(200);
        expect(response.body.status).toBeDefined();
        expect(response.body.services.postgresql.status).toBe('healthy');
        expect(response.body.services.redis.status).toBe('healthy');
    });
});
//# sourceMappingURL=health.e2e-spec.js.map