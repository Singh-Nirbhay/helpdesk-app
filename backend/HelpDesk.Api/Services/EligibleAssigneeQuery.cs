using HelpDesk.Api.Constants;
using HelpDesk.Api.Data;
using HelpDesk.Api.Data.Entities;

namespace HelpDesk.Api.Services;

internal static class EligibleAssigneeQuery
{
    public static IQueryable<ApplicationUser> Create(
        HelpDeskDbContext context)
    {
        var eligibleUserIds =
            from membership in context.UserRoles
            join role in context.Roles
                on membership.RoleId equals role.Id
            where role.Name == AppRoles.Agent
                || role.Name == AppRoles.Manager
                || role.Name == AppRoles.Admin
            select membership.UserId;

        return context.Users.Where(
            user => eligibleUserIds.Contains(user.Id));
    }
}