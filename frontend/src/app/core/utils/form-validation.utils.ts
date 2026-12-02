import { FormControl } from '@angular/forms';
import type { FormGroup } from '@angular/forms';

import type {
  ParsedApiError,
  ServerValidationErrors
} from '../models/api-error.models';

export function applyServerValidationErrors(
  form: FormGroup,
  fieldErrors: ServerValidationErrors,
  editableFields?: readonly string[]
): string[] {
  const unmatchedMessages: string[] = [];

  for (const [field, messages] of Object.entries(fieldErrors)) {
    if (messages.length === 0) {
      continue;
    }

    const control = getEditableControl(
      form,
      field,
      editableFields
    );

    if (control === null) {
      unmatchedMessages.push(...messages);
      continue;
    }

    control.setErrors({
      ...control.errors,
      serverError: messages.join(' ')
    });

    control.markAsTouched();
  }

  return [...new Set(unmatchedMessages)];
}

export function resolveFormError(
  form: FormGroup,
  error: ParsedApiError,
  editableFields?: readonly string[]
): string | null {
  if (
    error.status !== 400 ||
    Object.keys(error.fieldErrors).length === 0
  ) {
    return error.message;
  }

  const unmatchedMessages = applyServerValidationErrors(
    form,
    error.fieldErrors,
    editableFields
  );

  return unmatchedMessages.length > 0
    ? unmatchedMessages.join(' ')
    : null;
}

function getEditableControl(
  form: FormGroup,
  field: string,
  editableFields?: readonly string[]
): FormControl | null {
  if (
    editableFields !== undefined &&
    !editableFields.includes(field)
  ) {
    return null;
  }

  if (!Object.hasOwn(form.controls, field)) {
    return null;
  }

  const control = form.get([field]);

  return control instanceof FormControl && control.enabled
    ? control
    : null;
}
