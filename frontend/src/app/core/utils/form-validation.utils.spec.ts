import { HttpErrorResponse } from '@angular/common/http';

import {
  FormControl,
  FormGroup,
  Validators
} from '@angular/forms';

import { describe, expect, it } from 'vitest';

import { parseApiError } from './api-error.utils';

import {
  applyServerValidationErrors,
  resolveFormError
} from './form-validation.utils';

describe('applyServerValidationErrors', () => {

  it('maps errors to matching controls and marks them as touched', () => {
    const form = new FormGroup({
      title: new FormControl('Original title'),
      categoryId: new FormControl(2)
    });

    const originalValues = form.getRawValue();

    const unmatched = applyServerValidationErrors(form, {
      title: [
        'Title was rejected.',
        'Enter a different title.'
      ],
      categoryId: ['Invalid category.']
    });

    expect(form.controls.title.errors).toEqual({
      serverError: 'Title was rejected. Enter a different title.'
    });

    expect(form.controls.categoryId.errors).toEqual({
      serverError: 'Invalid category.'
    });

    expect(form.controls.title.touched).toBe(true);
    expect(form.controls.categoryId.touched).toBe(true);

    expect(form.getRawValue()).toEqual(originalValues);
    expect(form.invalid).toBe(true);
    expect(unmatched).toEqual([]);
  });

  it('preserves existing client-side validation errors', () => {
    const form = new FormGroup({
      title: new FormControl('', Validators.required)
    });

    applyServerValidationErrors(form, {
      title: ['Title was rejected by the server.']
    });

    expect(form.controls.title.errors).toEqual({
      required: true,
      serverError: 'Title was rejected by the server.'
    });
  });

  it('replaces an older server error for the same control', () => {
    const form = new FormGroup({
      title: new FormControl('Original title')
    });

    applyServerValidationErrors(form, {
      title: ['First server error.']
    });

    applyServerValidationErrors(form, {
      title: ['Latest server error.']
    });

    expect(form.controls.title.errors).toEqual({
      serverError: 'Latest server error.'
    });
  });

  it('clears only the revalidated control server error', () => {
    const form = new FormGroup({
      title: new FormControl('Original title'),
      description: new FormControl('Original description')
    });

    applyServerValidationErrors(form, {
      title: ['Title rejected.'],
      description: ['Description rejected.']
    });

    form.controls.title.setValue('Updated title');

    expect(form.controls.title.errors).toBeNull();

    expect(form.controls.description.errors).toEqual({
      serverError: 'Description rejected.'
    });

    expect(form.invalid).toBe(true);
  });

  it('retains client validation when the new value is invalid', () => {
    const form = new FormGroup({
      title: new FormControl(
        'Original title',
        Validators.required
      )
    });

    applyServerValidationErrors(form, {
      title: ['Title rejected.']
    });

    form.controls.title.setValue('');

    expect(form.controls.title.errors).toEqual({
      required: true
    });

    expect(form.invalid).toBe(true);

    form.controls.title.setValue('Valid title');

    expect(form.controls.title.errors).toBeNull();
    expect(form.valid).toBe(true);
  });

  it('clears server errors when the form is reset', () => {
    const form = new FormGroup({
      title: new FormControl('Original title')
    });

    applyServerValidationErrors(form, {
      title: ['Title rejected.']
    });

    form.reset({
      title: 'Reloaded title'
    });

    expect(form.controls.title.errors).toBeNull();
    expect(form.controls.title.touched).toBe(false);
    expect(form.valid).toBe(true);
  });

  it('returns unmatched messages without duplicates', () => {
    const form = new FormGroup({
      email: new FormControl('customer@example.test')
    });

    const unmatched = applyServerValidationErrors(form, {
      registration: [
        'Registration could not be completed.'
      ],
      request: [
        'Registration could not be completed.'
      ],
      rowVersion: [
        'Invalid ticket version.'
      ]
    });

    expect(unmatched).toEqual([
      'Registration could not be completed.',
      'Invalid ticket version.'
    ]);

    expect(form.valid).toBe(true);
  });

  it('does not attach errors to role-restricted controls', () => {
    const form = new FormGroup({
      title: new FormControl('Original title'),
      priorityId: new FormControl(3)
    });

    const unmatched = applyServerValidationErrors(
      form,
      {
        title: ['Title cannot be modified.'],
        priorityId: ['Invalid priority.']
      },
      ['priorityId']
    );

    expect(form.controls.title.errors).toBeNull();

    expect(form.controls.priorityId.errors).toEqual({
      serverError: 'Invalid priority.'
    });

    expect(unmatched).toEqual([
      'Title cannot be modified.'
    ]);
  });

  it('returns errors belonging to disabled controls', () => {
    const form = new FormGroup({
      title: new FormControl({
        value: 'Read-only title',
        disabled: true
      }),
      priorityId: new FormControl(3)
    });

    const unmatched = applyServerValidationErrors(form, {
      title: ['Title rejected.']
    });

    expect(form.controls.title.errors).toBeNull();
    expect(form.controls.title.touched).toBe(false);
    expect(form.controls.title.disabled).toBe(true);

    expect(unmatched).toEqual(['Title rejected.']);
  });

  it('does not interpret unknown names as nested control paths', () => {
    const form = new FormGroup({
      address: new FormGroup({
        city: new FormControl('Ahmedabad')
      })
    });

    const unmatched = applyServerValidationErrors(form, {
      'address.city': ['Invalid city.'],
      address: ['Invalid address.'],
      constructor: ['Unknown field.']
    });

    expect(form.controls.address.errors).toBeNull();

    expect(
      form.controls.address.controls.city.errors
    ).toBeNull();

    expect(unmatched).toEqual([
      'Invalid city.',
      'Invalid address.',
      'Unknown field.'
    ]);
  });

  it('ignores empty message arrays', () => {
    const form = new FormGroup({
      title: new FormControl('Original title')
    });

    const unmatched = applyServerValidationErrors(form, {
      title: []
    });

    expect(form.controls.title.errors).toBeNull();
    expect(form.controls.title.touched).toBe(false);
    expect(form.valid).toBe(true);
    expect(unmatched).toEqual([]);
  });
});

describe('resolveFormError', () => {

  it('returns null when every validation error is mapped', () => {
    const form = new FormGroup({
      title: new FormControl('Original title')
    });

    const parsed = parseApiError(new HttpErrorResponse({
      status: 400,
      error: {
        title: 'Validation failed.',
        errors: {
          title: ['Title rejected.']
        }
      }
    }));

    expect(resolveFormError(form, parsed)).toBeNull();

    expect(form.controls.title.errors).toEqual({
      serverError: 'Title rejected.'
    });
  });

  it('returns only unmatched messages for the form alert', () => {
    const form = new FormGroup({
      email: new FormControl('customer@example.test')
    });

    const parsed = parseApiError(new HttpErrorResponse({
      status: 400,
      error: {
        title: 'Validation failed.',
        errors: {
          email: ['Invalid email.'],
          registration: [
            'Registration could not be completed.'
          ]
        }
      }
    }));

    expect(resolveFormError(form, parsed)).toBe(
      'Registration could not be completed.'
    );

    expect(form.controls.email.errors).toEqual({
      serverError: 'Invalid email.'
    });
  });

  it('returns the business error when no field errors exist', () => {
    const form = new FormGroup({
      categoryId: new FormControl(2)
    });

    const parsed = parseApiError(new HttpErrorResponse({
      status: 400,
      error: {
        title: 'Bad Request',
        detail: 'The selected category is inactive.'
      }
    }));

    expect(resolveFormError(form, parsed)).toBe(
      'The selected category is inactive.'
    );

    expect(form.valid).toBe(true);
  });

  it('does not mutate form controls for a non-400 error', () => {
    const form = new FormGroup({
      title: new FormControl('Original title')
    });

    const message = resolveFormError(form, {
      status: 403,
      message: 'You cannot update this ticket.',
      traceId: null,
      fieldErrors: {
        title: ['Unexpected validation error.']
      }
    });

    expect(message).toBe(
      'You cannot update this ticket.'
    );

    expect(form.controls.title.errors).toBeNull();
    expect(form.valid).toBe(true);
  });
});
