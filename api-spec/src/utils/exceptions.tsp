import "@typespec/http";
import "@typespec/rest";
import "@typespec/openapi3";

namespace api.Utils.Exception;

@doc("request and OpenTelemetry identifiers attached to an API error")
model ApiObservabilityError {
  @doc("application-level ID used to correlate an operation across components")
  correlationId: string;

  @doc("ID for the individual HTTP request handled by the service")
  requestId: string;

  @doc("OpenTelemetry ID shared by spans in the distributed trace")
  traceId: string;

  @doc("OpenTelemetry ID for a specific span within the trace")
  spanId: string;
}

@doc("default error model")
model DefaultException<Status, Message> {
  @doc("status code")
  status: Status;

  @doc("error code")
  code?: string | null;

  @doc("error message")
  message: Message[];

  @doc("additional error details when available")
  details?: unknown[];

  @doc("exception class name")
  name: string;

  @doc("timestamp that error occur")
  timestamp: string;

  @doc("path error")
  path: string;

  @doc("request and OpenTelemetry identifiers")
  observability: ApiObservabilityError;
}

@doc("default exception reponse")
model ApiErrorType<Status extends int16, Message extends string> {
  error: DefaultException<Status, Message>;
}

@doc("When resource not found.")
@error
model ApiNotFoundException<Message extends string> {
  ...ApiErrorType<404, Message>;
}

@doc("When input is invalid.")
@error
model ApiBadRequestException<Message extends string> {
  ...ApiErrorType<400, Message>;
}

@doc("When conflict occour.")
@error
model ApiConflictException<Message extends string> {
  ...ApiErrorType<409, Message>;
}

@doc("When unauthorized occour.")
@error
model ApiUnauthorizedException<Message extends string> {
  ...ApiErrorType<401, Message>;
}
