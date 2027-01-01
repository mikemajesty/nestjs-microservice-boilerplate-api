# Utils

Collection of utility functions and helpers that enhance development experience across the application.

## Available Utilities

- [**Schema**](./schema.md) | [📄 Code](../../src/utils/schema.ts) - Shared Zod schemas, inferred types, entity lifecycle fields, and test-data generation
- [**UseCase**](./usecase.md) | [📄 Code](../../src/utils/domain/usecase.ts) - Clean architecture interface for business logic implementation
- [**Types**](./types.md) | [📄 Code](../../src/utils/types.ts) - TypeScript utilities and Zod schema inference helpers
- [**Tracing**](./tracing.md) | [📄 Code](../../src/utils/tracing.ts) - OpenTelemetry integration for distributed tracing
- [**Text**](./text.md) | [📄 Code](../../src/utils/text.ts) - String processing and text transformation helpers
- [**Sort**](./sort.md) | [📄 Code](../../src/utils/sort.ts) - Sorting algorithms and standardized list operations
- [**Search**](./search.md) | [📄 Code](../../src/utils/search.ts) - Search and filtering functionality across data sources
- [**Locale**](./locale.md) | [📄 Code](../../src/utils/locale.ts) - Request-scoped locale used for translated validation messages
- [**Request**](./request.md) | [📄 Code](../../src/utils/request/) - HTTP request/response types and request lifecycle utilities
- [**Pagination**](./pagination.md) | [📄 Code](../../src/utils/pagination.ts) - Pagination logic and response formatting
- [**Mongoose**](./mongoose.md) | [📄 Code](../../src/utils/mongoose.ts) - MongoDB text search utilities with diacritic handling
- [**UUID**](./uuid.md) | [📄 Code](../../src/utils/uuid.ts) - UUID generation (v4, v7 and deterministic v5)
- [**Jitter**](./jitter.md) | [📄 Code](../../src/utils/jitter.ts) - Controlled random variation for TTLs, retries, and scheduled work
- [**Single Flight**](./single-flight.md) | [📄 Code](../../src/utils/single-flight.ts) - Deduplicates concurrent calls by key, like Go's singleflight
- [**Http Status**](./http-status.md) | [📄 Code](../../src/utils/http-status.ts) - HTTP status codes and user-friendly error messages
- [**Namespaces**](./namespaces.md) | [📄 Code](../../src/utils/namespaces.ts) - Stable structured identifiers for cache and external boundaries
- [**Object**](./object.md) | [📄 Code](../../src/utils/object.ts) - Typed property names, safe nested access, and object helpers
- [**Exception**](./exception.md) | [📄 Code](../../src/utils/exception.ts) - Centralized exception handling and error management
- [**Excel**](./excel.md) | [📄 Code](../../src/utils/excel.ts) - Excel file generation with customizable formatting
- [**Entity**](./entity.md) | [📄 Code](../../src/utils/domain/entity.ts) - Base entity foundation for domain-driven design
- [**Value Object**](./value-object.md) | [📄 Code](../../src/utils/domain/value-object.ts) - Schema-parsed value data, equality by value, and a frozen instance
- [**Date**](./date.md) | [📄 Code](../../src/utils/date.ts) - Timezone-aware date manipulation and formatting
- [**Crypto**](./crypto.md) | [📄 Code](../../src/utils/crypto.ts) - Centralized cryptographic operations and security utilities
- [**Collection**](./collection.md) | [📄 Code](../../src/utils/collection.ts) - Array manipulation utilities replacing Lodash dependency
- [**Axios**](./axios.md) | [📄 Code](../../src/utils/axios.ts) - Enhanced HTTP client with retry logic and debugging tools
  \--
  Each utility is designed to be reusable, well-tested, and follows consistent patterns across the application.
