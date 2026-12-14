import swaggerJsdoc from 'swagger-jsdoc';

const options = {
  definition: {
    openapi: '3.0.3',
    info: {
      title: 'Voter App Backend API',
      version: '1.0.0',
      description: 'REST API for the Voter App backend with interactive Swagger UI documentation.',
    },
    servers: [
      {
        url: '/',
        description: 'Current server',
      },
    ],
    tags: [
      { name: 'Health', description: 'Service health check endpoints' },
      { name: 'Admin', description: 'Admin authentication and account management' },
      { name: 'Staff', description: 'Staff signup, signin, roles, and party access' },
      { name: 'Field Executives', description: 'Field executive signup, signin, and party access' },
      { name: 'Parties', description: 'Party -> Ward -> Voter hierarchy endpoints' },
      { name: 'Booths', description: 'Polling booth CRUD and search/pagination endpoints' },
      { name: 'Wards', description: 'Ward-level voter and family directories' },
      { name: 'Families', description: 'Indian voter family records' },
      { name: 'Voters', description: 'Indian voter roll records and status updates' },
      { name: 'Polls', description: 'Voter poll management and voting endpoints' },
    ],
    components: {
      securitySchemes: {
        BearerAuth: {
          type: 'http',
          scheme: 'bearer',
          bearerFormat: 'JWT',
        },
      },
      schemas: {
        HealthResponse: {
          type: 'object',
          properties: {
            status: { type: 'string', example: 'ok' },
            database: { type: 'string', example: 'connected' },
            uptime: { type: 'number', example: 12.345 },
            timestamp: { type: 'string', format: 'date-time' },
          },
        },
        DbHealthResponse: {
          type: 'object',
          properties: {
            status: { type: 'string', example: 'ok' },
            database: { type: 'string', example: 'connected' },
            timestamp: { type: 'string', format: 'date-time' },
          },
        },
        PollOption: {
          type: 'object',
          properties: {
            id: { type: 'string', example: 'opt-1' },
            label: { type: 'string', example: 'Option A' },
            votes: { type: 'integer', example: 3 },
          },
        },
        Poll: {
          type: 'object',
          properties: {
            id: { type: 'string', example: '1' },
            question: { type: 'string', example: 'Which feature should we prioritize next?' },
            options: {
              type: 'array',
              items: { $ref: '#/components/schemas/PollOption' },
            },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        CreatePollRequest: {
          type: 'object',
          required: ['question', 'options'],
          properties: {
            question: { type: 'string', example: 'Best day for the community townhall?' },
            options: {
              type: 'array',
              minItems: 2,
              items: { type: 'string' },
              example: ['Wednesday', 'Friday'],
            },
          },
        },
        VoteRequest: {
          type: 'object',
          required: ['optionId'],
          properties: {
            optionId: { type: 'string', example: 'opt-1' },
          },
        },
        ErrorResponse: {
          type: 'object',
          properties: {
            error: { type: 'string', example: 'Resource not found' },
          },
        },
        MessageResponse: {
          type: 'object',
          properties: {
            message: { type: 'string', example: 'Operation completed successfully' },
          },
        },
        AdminUser: {
          type: 'object',
          properties: {
            id: { type: 'integer', example: 1 },
            partyId: { type: 'integer', nullable: true, example: 1 },
            partyCode: { type: 'string', nullable: true, example: 'PTY-DL-01' },
            partyName: { type: 'string', nullable: true, example: 'Janata Vikas Morcha' },
            name: { type: 'string', example: 'Super Admin' },
            email: { type: 'string', format: 'email', example: 'admin@voterapp.com' },
            role: { type: 'string', example: 'admin' },
            isActive: { type: 'boolean', example: true },
            lastLoginAt: { type: 'string', format: 'date-time', nullable: true },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        AdminRegisterRequest: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            name: { type: 'string', example: 'Super Admin' },
            email: { type: 'string', format: 'email', example: 'admin@voterapp.com' },
            password: { type: 'string', minLength: 8, example: 'StrongPass123!' },
            partyCode: { type: 'string', example: 'PTY-DL-01' },
          },
        },
        AdminLoginRequest: {
          type: 'object',
          required: ['email', 'password'],
          properties: {
            email: { type: 'string', format: 'email', example: 'admin@voterapp.com' },
            password: { type: 'string', example: 'StrongPass123!' },
          },
        },
        AdminLoginResponse: {
          type: 'object',
          properties: {
            token: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
            tokenType: { type: 'string', example: 'Bearer' },
            expiresIn: { type: 'string', nullable: true, example: null },
            admin: { $ref: '#/components/schemas/AdminUser' },
          },
        },
        ChangePasswordRequest: {
          type: 'object',
          required: ['currentPassword', 'newPassword'],
          properties: {
            currentPassword: { type: 'string', example: 'StrongPass123!' },
            newPassword: { type: 'string', minLength: 8, example: 'NewStrongPass456!' },
          },
        },
        StatusColorCountMap: {
          type: 'object',
          properties: {
            green: { type: 'integer', example: 7 },
            red: { type: 'integer', example: 2 },
            yellow: { type: 'integer', example: 4 },
            white: { type: 'integer', example: 1 },
            chocolate: { type: 'integer', example: 1 },
            orange: { type: 'integer', example: 2 },
            blue: { type: 'integer', example: 1 },
            violet: { type: 'integer', example: 1 },
            pink: { type: 'integer', example: 2 },
            pending: { type: 'integer', example: 3 },
          },
        },
        StatusColorReportItem: {
          type: 'object',
          properties: {
            colorCode: { type: 'string', nullable: true, example: 'green' },
            meaning: { type: 'string', nullable: true, example: 'loyal' },
            status: { type: 'string', example: 'loyal' },
            count: { type: 'integer', example: 7 },
            percentage: { type: 'number', example: 29.17 },
          },
        },
        WardStatusColorBreakdown: {
          type: 'object',
          properties: {
            partyCode: { type: 'string', nullable: true, example: 'PTY-DL-01' },
            wardNo: { type: 'string', example: '24' },
            wardName: { type: 'string', example: 'Shastri Nagar - Ward 24' },
            totalVoters: { type: 'integer', example: 20 },
            visitedVoters: { type: 'integer', example: 18 },
            pendingVoters: { type: 'integer', example: 2 },
            counts: { $ref: '#/components/schemas/StatusColorCountMap' },
          },
        },
        StatusColorReportResponse: {
          type: 'object',
          properties: {
            partyCode: { type: 'string', nullable: true, example: 'PTY-DL-01' },
            totalVoters: { type: 'integer', example: 24 },
            visitedVoters: { type: 'integer', example: 21 },
            pendingVoters: { type: 'integer', example: 3 },
            counts: { $ref: '#/components/schemas/StatusColorCountMap' },
            statusColors: {
              type: 'array',
              items: { $ref: '#/components/schemas/StatusColorReportItem' },
            },
            byWard: {
              type: 'array',
              items: { $ref: '#/components/schemas/WardStatusColorBreakdown' },
            },
          },
        },
        ReportStatsResponse: {
          type: 'object',
          properties: {
            partyCode: { type: 'string', nullable: true, example: 'PTY-DL-01' },
            totalVoters: { type: 'integer', example: 24 },
            visitedVoters: { type: 'integer', example: 21 },
            pendingVoters: { type: 'integer', example: 3 },
            totalBooths: { type: 'integer', example: 4 },
          },
        },
        AdminDashboardStatsResponse: {
          type: 'object',
          properties: {
            partyCode: { type: 'string', nullable: true, example: 'PTY-DL-01' },
            totalVoters: { type: 'integer', example: 24 },
            totalWards: { type: 'integer', example: 2 },
            totalBooths: { type: 'integer', example: 4 },
          },
        },
        DashboardWardDefinition: {
          type: 'object',
          properties: {
            id: { type: 'integer', example: 1 },
            wardNo: { type: 'string', example: '24' },
            name: { type: 'string', example: 'Shastri Nagar - Ward 24' },
            zone: { type: 'string', enum: ['Zone A', 'Zone B', 'Zone C', 'Zone D'], example: 'Zone A' },
            totalElectors: { type: 'integer', example: 20 },
            pendingBloAudit: { type: 'integer', example: 2 },
            boothsCount: { type: 'integer', example: 3 },
            amfCompliantBooths: { type: 'integer', example: 3 },
            slaCompliance: { type: 'number', example: 90 },
            eroOfficer: { type: 'string', example: 'A. Kulkarni' },
          },
        },
        DashboardWardVerificationChartItem: {
          type: 'object',
          properties: {
            id: { type: 'integer', example: 1 },
            wardNo: { type: 'string', example: '24' },
            code: { type: 'string', example: 'W-24' },
            name: { type: 'string', example: 'Shastri Nagar - Ward 24' },
            zone: { type: 'string', enum: ['Zone A', 'Zone B', 'Zone C', 'Zone D'], example: 'Zone A' },
            totalElectors: { type: 'integer', example: 20 },
            verifiedRoll: { type: 'integer', example: 18 },
            pendingBloAudit: { type: 'integer', example: 2 },
            slaCompliance: { type: 'number', example: 90 },
            eroOfficer: { type: 'string', example: 'A. Kulkarni' },
          },
        },
        DashboardWardVerificationChartResponse: {
          type: 'object',
          properties: {
            partyCode: { type: 'string', nullable: true, example: 'PTY-DL-01' },
            totalWards: { type: 'integer', example: 2 },
            wards: {
              type: 'array',
              items: { $ref: '#/components/schemas/DashboardWardVerificationChartItem' },
            },
          },
        },
        VoterDistributionSegment: {
          type: 'object',
          properties: {
            id: { type: 'string', enum: ['loyal', 'opposition', 'neutral', 'others'], example: 'loyal' },
            label: { type: 'string', example: 'Loyal' },
            count: { type: 'integer', example: 7 },
            percentage: { type: 'integer', example: 29 },
            color: { type: 'string', example: '#16A34A' },
            labelColor: { type: 'string', example: '#FFFFFF' },
            pillBg: { type: 'string', example: '#E6F7ED' },
            pillText: { type: 'string', example: '#15803D' },
          },
        },
        FieldExecutive: {
          type: 'object',
          properties: {
            id: { type: 'integer', example: 1 },
            partyId: { type: 'integer', example: 1 },
            partyCode: { type: 'string', example: 'PTY-DL-01' },
            partyName: { type: 'string', example: 'Janata Vikas Morcha' },
            name: { type: 'string', example: 'Amit Verma' },
            phone: { type: 'string', example: '+919811234567' },
            email: { type: 'string', format: 'email', example: 'amit.fe@voterapp.com' },
            role: {
              type: 'string',
              enum: ['field_executive', 'event_executive', 'pr_office_executive'],
              example: 'field_executive',
            },
            isActive: { type: 'boolean', example: true },
            status: { type: 'string', enum: ['active', 'inactive'], example: 'active' },
            lastLoginAt: { type: 'string', format: 'date-time', nullable: true },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        FieldExecutiveSummary: {
          allOf: [
            { $ref: '#/components/schemas/FieldExecutive' },
            {
              type: 'object',
              properties: {
                visitedVotersCount: { type: 'integer', example: 12 },
                supportiveVotersCount: { type: 'integer', example: 5 },
              },
            },
          ],
        },
        FieldExecutiveListResponse: {
          type: 'object',
          properties: {
            data: {
              type: 'array',
              items: { $ref: '#/components/schemas/FieldExecutiveSummary' },
            },
            pagination: { $ref: '#/components/schemas/PaginationMeta' },
          },
        },
        FieldExecutiveVisitStats: {
          type: 'object',
          properties: {
            totalVisited: { type: 'integer', example: 12 },
            partyTotalVoters: { type: 'integer', example: 24 },
            visitPercentage: { type: 'number', example: 50 },
            counts: { $ref: '#/components/schemas/StatusColorCountMap' },
            statusColors: {
              type: 'array',
              items: { $ref: '#/components/schemas/StatusColorReportItem' },
            },
          },
        },
        FieldExecutiveDetailResponse: {
          allOf: [
            { $ref: '#/components/schemas/FieldExecutiveSummary' },
            {
              type: 'object',
              properties: {
                visitStats: { $ref: '#/components/schemas/FieldExecutiveVisitStats' },
                visitedVoters: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/Voter' },
                },
              },
            },
          ],
        },
        FieldExecutiveSignupRequest: {
          type: 'object',
          required: ['name', 'phone', 'email', 'password', 'partyCode'],
          properties: {
            name: { type: 'string', example: 'Amit Verma' },
            phone: { type: 'string', example: '9811234567' },
            email: { type: 'string', format: 'email', example: 'amit.fe@voterapp.com' },
            password: { type: 'string', minLength: 8, example: 'FieldPass123!' },
            partyCode: { type: 'string', example: 'PTY-DL-01' },
            role: {
              type: 'string',
              enum: ['field_executive', 'event_executive', 'pr_office_executive'],
              default: 'field_executive',
              example: 'field_executive',
            },
          },
        },
        FieldExecutiveSigninRequest: {
          type: 'object',
          required: ['password'],
          properties: {
            identifier: {
              type: 'string',
              description: 'Phone number or email ID',
              example: '9811234567',
            },
            email: { type: 'string', format: 'email', example: 'amit.fe@voterapp.com' },
            phone: { type: 'string', example: '9811234567' },
            password: { type: 'string', example: 'FieldPass123!' },
          },
        },
        FieldExecutiveAuthResponse: {
          type: 'object',
          properties: {
            token: { type: 'string', example: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9...' },
            tokenType: { type: 'string', example: 'Bearer' },
            expiresIn: { type: 'string', nullable: true, example: null },
            role: {
              type: 'string',
              enum: ['field_executive', 'event_executive', 'pr_office_executive'],
              example: 'field_executive',
            },
            fieldExecutive: { $ref: '#/components/schemas/FieldExecutive' },
          },
        },
        ScrollPaginationMeta: {
          type: 'object',
          properties: {
            page: { type: 'integer', example: 1 },
            limit: { type: 'integer', example: 20 },
            offset: { type: 'integer', example: 0 },
            total: { type: 'integer', example: 35 },
            totalPages: { type: 'integer', example: 3 },
            hasMore: { type: 'boolean', example: true },
            hasNextPage: { type: 'boolean', example: true },
            hasPrevPage: { type: 'boolean', example: false },
            nextPage: { type: 'integer', nullable: true, example: 2 },
            nextOffset: { type: 'integer', nullable: true, example: 20 },
            nextLimit: { type: 'integer', nullable: true, example: 10 },
          },
        },
        ExecutiveVoterScrollResponse: {
          type: 'object',
          properties: {
            ward: {
              type: 'object',
              nullable: true,
              properties: {
                id: { type: 'integer', example: 1 },
                partyCode: { type: 'string', example: 'PTY-DL-01' },
                wardNo: { type: 'string', example: '24' },
                wardName: { type: 'string', example: 'Shastri Nagar - Ward 24' },
              },
            },
            data: {
              type: 'array',
              items: { $ref: '#/components/schemas/Voter' },
            },
            pagination: { $ref: '#/components/schemas/ScrollPaginationMeta' },
          },
        },
        ExecutiveVoterDetailResponse: {
          allOf: [
            { $ref: '#/components/schemas/Voter' },
            {
              type: 'object',
              properties: {
                family: { $ref: '#/components/schemas/FamilyWithMembers' },
              },
            },
          ],
        },
        ExecutiveWardStatItem: {
          type: 'object',
          properties: {
            wardId: { type: 'integer', example: 21 },
            wardNo: { type: 'string', example: '24' },
            wardName: { type: 'string', example: 'Shastri Nagar - Ward 24' },
            totalVoters: { type: 'integer', example: 20 },
            visitedVoters: { type: 'integer', example: 18 },
            pendingVoters: { type: 'integer', example: 2 },
          },
        },
        ExecutiveReportStatsResponse: {
          type: 'object',
          properties: {
            partyCode: { type: 'string', nullable: true, example: 'PTY-DL-01' },
            totalVoters: { type: 'integer', example: 24 },
            visitedVoters: { type: 'integer', example: 21 },
            pendingVoters: { type: 'integer', example: 3 },
            byWard: {
              type: 'array',
              items: { $ref: '#/components/schemas/ExecutiveWardStatItem' },
            },
          },
        },
        AreaProgressItem: {
          type: 'object',
          properties: {
            name: { type: 'string', example: 'Street No. 4, Shastri Nagar' },
            percentage: { type: 'integer', example: 80 },
            visitedCount: { type: 'integer', example: 280 },
            totalCount: { type: 'integer', example: 350 },
          },
        },
        ExecutiveWardProgressItem: {
          allOf: [
            { $ref: '#/components/schemas/ExecutiveWardStatItem' },
            {
              type: 'object',
              properties: {
                percentage: { type: 'number', example: 90 },
              },
            },
          ],
        },
        Family: {
          type: 'object',
          properties: {
            id: { type: 'integer', example: 1 },
            familyCode: { type: 'string', example: 'FAM-DL-101' },
            headName: { type: 'string', example: 'Rajesh Kumar Sharma' },
            houseNo: { type: 'string', example: 'B-42' },
            addressLine: { type: 'string', example: 'Street No. 4, Laxmi Nagar' },
            wardNo: { type: 'string', example: 'Ward-212' },
            pollingBooth: { type: 'string', example: 'Govt. Boys Senior Secondary School, Laxmi Nagar (Booth 14)' },
            constituency: { type: 'string', example: 'Laxmi Nagar' },
            city: { type: 'string', example: 'New Delhi' },
            state: { type: 'string', example: 'Delhi' },
            pincode: { type: 'string', example: '110092' },
            memberCount: { type: 'integer', example: 4 },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        Voter: {
          type: 'object',
          properties: {
            id: { type: 'integer', example: 1 },
            wardId: { type: 'integer', nullable: true, example: 1 },
            wardNo: { type: 'string', nullable: true, example: '24' },
            wardName: { type: 'string', nullable: true, example: 'Shastri Nagar - Ward 24' },
            familyId: { type: 'integer', example: 1 },
            epicNumber: { type: 'string', example: 'DLX4829101' },
            fullName: { type: 'string', example: 'Rajesh Kumar Sharma' },
            relationType: { type: 'string', enum: ['Father', 'Mother', 'Husband', 'Wife', 'Other'], example: 'Father' },
            relativeName: { type: 'string', example: 'Harish Chandra Sharma' },
            relationshipToHead: { type: 'string', example: 'Head' },
            gender: { type: 'string', enum: ['Male', 'Female', 'Other'], example: 'Male' },
            age: { type: 'integer', example: 52 },
            dateOfBirth: { type: 'string', format: 'date', example: '1974-03-14' },
            mobile: { type: 'string', nullable: true, example: '+919811234501' },
            partNumber: { type: 'string', example: '114' },
            serialNumber: { type: 'integer', example: 101 },
            colorCode: {
              type: 'string',
              nullable: true,
              enum: ['green', 'red', 'yellow', 'white', 'chocolate', 'orange', 'blue', 'violet', 'pink'],
              example: 'green',
            },
            status: { type: 'string', example: 'pending' },
            isVisited: { type: 'boolean', example: false },
            isVip: { type: 'boolean', example: false },
            total_pr_visit_count: { type: 'integer', example: 0 },
            pr_visit_reasons: {
              type: 'array',
              items: { type: 'string' },
              example: ['Ration card correction', 'Water supply issue'],
            },
            event_visit_count: { type: 'integer', example: 0 },
            visited_event_ids: {
              type: 'array',
              items: { type: 'integer' },
              example: [1, 3],
            },
            family: { $ref: '#/components/schemas/Family' },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        FamilyWithMembers: {
          allOf: [
            { $ref: '#/components/schemas/Family' },
            {
              type: 'object',
              properties: {
                members: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/Voter' },
                },
              },
            },
          ],
        },
        VoterStatusColor: {
          type: 'object',
          properties: {
            colorCode: { type: 'string', example: 'green' },
            meaning: { type: 'string', nullable: true, example: 'loyal' },
            status: { type: 'string', example: 'loyal' },
          },
        },
        UpdateVoterColorStatusRequest: {
          type: 'object',
          properties: {
            colorCode: {
              type: 'string',
              enum: ['green', 'red', 'yellow', 'white', 'chocolate', 'orange', 'blue', 'violet', 'pink'],
              example: 'green',
            },
            status: { type: 'string', example: 'loyal' },
            applyToFamily: {
              type: 'boolean',
              description: 'Automatically applies color code to all family members for field executives (defaults to true for executives, false for admins)',
              example: true,
            },
          },
        },
        UpdateVoterVipRequest: {
          type: 'object',
          properties: {
            isVip: {
              type: 'boolean',
              description: 'Mark (true) or unmark (false) voter as VIP. Defaults to true if omitted.',
              default: true,
              example: true,
            },
          },
        },
        WardSummary: {
          type: 'object',
          properties: {
            id: { type: 'integer', example: 1 },
            partyId: { type: 'integer', example: 1 },
            partyCode: { type: 'string', example: 'PTY-DL-01' },
            partyName: { type: 'string', example: 'Janata Vikas Morcha' },
            wardNo: { type: 'string', example: '24' },
            wardName: { type: 'string', example: 'Shastri Nagar - Ward 24' },
            pollingBooth: { type: 'string', example: 'Govt. Boys Senior Secondary School, Ward 24' },
            constituency: { type: 'string', example: 'Laxmi Nagar' },
            city: { type: 'string', example: 'New Delhi' },
            state: { type: 'string', example: 'Delhi' },
            pincode: { type: 'string', example: '110092' },
            familyCount: { type: 'integer', example: 5 },
            voterCount: { type: 'integer', example: 20 },
          },
        },
        Party: {
          type: 'object',
          properties: {
            id: { type: 'integer', example: 1 },
            partyCode: { type: 'string', example: 'PTY-DL-01' },
            name: { type: 'string', example: 'Janata Vikas Morcha' },
            shortName: { type: 'string', nullable: true, example: 'JVM' },
            symbol: { type: 'string', nullable: true, example: 'Rising Sun' },
            city: { type: 'string', example: 'New Delhi' },
            state: { type: 'string', example: 'Delhi' },
            isActive: { type: 'boolean', example: true },
            wardCount: { type: 'integer', example: 2 },
            familyCount: { type: 'integer', example: 6 },
            voterCount: { type: 'integer', example: 24 },
            createdAt: { type: 'string', format: 'date-time' },
          },
        },
        PartyWithWards: {
          allOf: [
            { $ref: '#/components/schemas/Party' },
            {
              type: 'object',
              properties: {
                wards: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/WardSummary' },
                },
              },
            },
          ],
        },
        FieldExecutivePartyStats: {
          type: 'object',
          properties: {
            totalVoters: { type: 'integer', example: 24 },
            visitedVoters: { type: 'integer', example: 21 },
            supportiveVoters: { type: 'integer', example: 7 },
          },
        },
        FieldExecutivePartyResponse: {
          allOf: [
            { $ref: '#/components/schemas/PartyWithWards' },
            {
              type: 'object',
              properties: {
                stats: { $ref: '#/components/schemas/FieldExecutivePartyStats' },
              },
            },
          ],
        },
        ActorPartyCodeResponse: {
          type: 'object',
          properties: {
            role: { type: 'string', enum: ['admin', 'field_executive'], example: 'admin' },
            staffRole: { type: 'string', nullable: true, example: 'field_executive' },
            userId: { type: 'integer', example: 1 },
            name: { type: 'string', example: 'Super Admin' },
            email: { type: 'string', format: 'email', example: 'admin@example.com' },
            partyId: { type: 'integer', example: 1 },
            partyCode: { type: 'string', example: 'PTY-DL-01' },
            partyName: { type: 'string', nullable: true, example: 'Janata Vikas Morcha' },
          },
        },
        ActorPartyData: {
          type: 'object',
          properties: {
            role: { type: 'string', enum: ['admin', 'field_executive'], example: 'admin' },
            staffRole: { type: 'string', nullable: true, example: 'field_executive' },
            partyCode: { type: 'string', example: 'PTY-DL-01' },
            party: { $ref: '#/components/schemas/PartyWithWards' },
            families: {
              type: 'array',
              items: { $ref: '#/components/schemas/Family' },
            },
            voters: {
              type: 'array',
              items: { $ref: '#/components/schemas/Voter' },
            },
          },
        },
        PaginationMeta: {
          type: 'object',
          properties: {
            page: { type: 'integer', example: 1 },
            limit: { type: 'integer', example: 10 },
            total: { type: 'integer', example: 4 },
            totalPages: { type: 'integer', example: 1 },
            hasNextPage: { type: 'boolean', example: false },
            hasPrevPage: { type: 'boolean', example: false },
          },
        },
        PaginatedWardsResponse: {
          type: 'object',
          properties: {
            data: {
              type: 'array',
              items: { $ref: '#/components/schemas/WardSummary' },
            },
            pagination: { $ref: '#/components/schemas/PaginationMeta' },
          },
        },
        PaginatedVotersResponse: {
          type: 'object',
          properties: {
            data: {
              type: 'array',
              items: { $ref: '#/components/schemas/Voter' },
            },
            pagination: { $ref: '#/components/schemas/PaginationMeta' },
          },
        },
        Booth: {
          type: 'object',
          properties: {
            id: { type: 'integer', example: 1 },
            partyId: { type: 'integer', example: 1 },
            partyCode: { type: 'string', example: 'PTY-DL-01' },
            partyName: { type: 'string', example: 'Janata Vikas Morcha' },
            wardId: { type: 'integer', example: 1 },
            wardNo: { type: 'string', example: '24' },
            wardName: { type: 'string', example: 'Shastri Nagar - Ward 24' },
            boothCode: { type: 'string', example: 'BTH-DL-01-W24-1' },
            boothNumber: { type: 'string', example: '1' },
            name: { type: 'string', example: 'Govt. Boys Senior Secondary School, Ward 24 (Booth 1)' },
            address: { type: 'string', nullable: true, example: 'Street No. 4, Shastri Nagar' },
            city: { type: 'string', example: 'New Delhi' },
            state: { type: 'string', example: 'Delhi' },
            pincode: { type: 'string', example: '110092' },
            isActive: { type: 'boolean', example: true },
            familyCount: { type: 'integer', example: 2 },
            voterCount: { type: 'integer', example: 8 },
            createdAt: { type: 'string', format: 'date-time' },
            updatedAt: { type: 'string', format: 'date-time' },
          },
        },
        PaginatedBoothsResponse: {
          type: 'object',
          properties: {
            data: {
              type: 'array',
              items: { $ref: '#/components/schemas/Booth' },
            },
            pagination: { $ref: '#/components/schemas/PaginationMeta' },
          },
        },
        CreateBoothRequest: {
          type: 'object',
          required: ['boothNumber', 'name'],
          properties: {
            partyCode: { type: 'string', example: 'PTY-DL-01' },
            wardId: { type: 'integer', example: 1 },
            wardNo: { type: 'string', example: '24' },
            boothCode: { type: 'string', example: 'BTH-DL-01-W24-4' },
            boothNumber: { type: 'string', example: '4' },
            name: { type: 'string', example: 'DAV Public School, Ward 24 (Booth 4)' },
            address: { type: 'string', example: 'Block H, Shastri Nagar' },
            city: { type: 'string', example: 'New Delhi' },
            state: { type: 'string', example: 'Delhi' },
            pincode: { type: 'string', example: '110092' },
            isActive: { type: 'boolean', example: true },
          },
        },
        UpdateBoothRequest: {
          type: 'object',
          properties: {
            wardId: { type: 'integer', example: 1 },
            wardNo: { type: 'string', example: '24' },
            boothCode: { type: 'string', example: 'BTH-DL-01-W24-4' },
            boothNumber: { type: 'string', example: '4' },
            name: { type: 'string', example: 'DAV Public School Updated, Ward 24 (Booth 4)' },
            address: { type: 'string', nullable: true, example: 'Block H, Shastri Nagar' },
            city: { type: 'string', example: 'New Delhi' },
            state: { type: 'string', example: 'Delhi' },
            pincode: { type: 'string', example: '110092' },
            isActive: { type: 'boolean', example: true },
          },
        },
        WardStatsResponse: {
          type: 'object',
          properties: {
            totalWards: { type: 'integer', example: 2 },
            totalPollingBooths: { type: 'integer', example: 4 },
            listedVotersCount: { type: 'integer', example: 24 },
            totalFamilies: { type: 'integer', example: 6 },
            statusBreakdown: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  colorCode: { type: 'string', example: 'green' },
                  status: { type: 'string', example: 'loyal' },
                  count: { type: 'integer', example: 7 },
                },
              },
            },
          },
        },
        CreatePartyRequest: {
          type: 'object',
          required: ['partyCode', 'name', 'city', 'state'],
          properties: {
            partyCode: { type: 'string', example: 'PTY-KA-04' },
            name: { type: 'string', example: 'Karnataka Jan Ekta' },
            shortName: { type: 'string', example: 'KJE' },
            symbol: { type: 'string', example: 'Banyan Tree' },
            city: { type: 'string', example: 'Bengaluru' },
            state: { type: 'string', example: 'Karnataka' },
          },
        },
        CreateWardRequest: {
          type: 'object',
          required: ['wardNo', 'wardName', 'pollingBooth', 'constituency', 'pincode'],
          properties: {
            wardNo: { type: 'string', example: '26' },
            wardName: { type: 'string', example: 'Preet Vihar - Ward 26' },
            pollingBooth: { type: 'string', example: 'Govt. Senior Secondary School, Preet Vihar' },
            constituency: { type: 'string', example: 'Laxmi Nagar' },
            city: { type: 'string', example: 'New Delhi' },
            state: { type: 'string', example: 'Delhi' },
            pincode: { type: 'string', example: '110092' },
          },
        },
        CreateVoterInWardRequest: {
          type: 'object',
          required: ['epicNumber', 'fullName', 'relativeName', 'gender', 'age', 'dateOfBirth'],
          properties: {
            familyId: { type: 'integer', example: 1 },
            familyCode: { type: 'string', example: 'FAM-W24-001' },
            family: {
              type: 'object',
              properties: {
                familyCode: { type: 'string', example: 'FAM-W24-006' },
                headName: { type: 'string', example: 'Rakesh Joshi' },
                houseNo: { type: 'string', example: 'H-19' },
                addressLine: { type: 'string', example: 'Shastri Nagar' },
                pincode: { type: 'string', example: '110092' },
              },
            },
            epicNumber: { type: 'string', example: 'DLX2400601' },
            fullName: { type: 'string', example: 'Rakesh Joshi' },
            relationType: { type: 'string', enum: ['Father', 'Mother', 'Husband', 'Wife', 'Other'], example: 'Father' },
            relativeName: { type: 'string', example: 'Mohan Joshi' },
            relationshipToHead: { type: 'string', example: 'Head' },
            gender: { type: 'string', enum: ['Male', 'Female', 'Other'], example: 'Male' },
            age: { type: 'integer', example: 41 },
            dateOfBirth: { type: 'string', format: 'date', example: '1985-05-12' },
            mobile: { type: 'string', example: '+919811240601' },
            partNumber: { type: 'string', example: '243' },
            serialNumber: { type: 'integer', example: 21 },
            colorCode: {
              type: 'string',
              enum: ['green', 'red', 'yellow', 'white', 'chocolate', 'orange', 'blue', 'violet', 'pink'],
              example: 'green',
            },
          },
        },
        WardDetail: {
          allOf: [
            { $ref: '#/components/schemas/WardSummary' },
            {
              type: 'object',
              properties: {
                families: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/Family' },
                },
                voters: {
                  type: 'array',
                  items: { $ref: '#/components/schemas/Voter' },
                },
              },
            },
          ],
        },
      },
    },
  },
  apis: ['./src/routes/*.js'],
};

export const swaggerSpec = swaggerJsdoc(options);

/**
 * Builds an OpenAPI spec whose server URL matches the incoming request host,
 * so Swagger UI works from localhost and LAN/remote IPs alike.
 */
export function buildSwaggerSpecForRequest(req) {
  const host = req.get('host');
  if (!host) {
    return swaggerSpec;
  }

  return {
    ...swaggerSpec,
    servers: [
      {
        url: `${req.protocol}://${host}`,
        description: 'Current server',
      },
    ],
  };
}
